/** @jsxImportSource @opentui/solid */
import { createEffect, createMemo, createSignal, on, onCleanup, Show } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import { Plugin } from "@opencode/plugin/tui"
import { compact, duration, field, fmtModel, fmtRate, meter, money } from "./lib/format.ts"
import {
  FAILURE_LIMIT,
  isDown,
  reasonFor,
  recordFailure,
  tickIntervalMs,
  type Failure,
} from "./lib/guard.ts"
import { claimInstance, releaseInstance, type InstanceStore } from "./lib/instance.ts"
import {
  CHARS_PER_TOKEN,
  INITIAL_RATE,
  calibrateFor,
  charsPerTokenFor,
  modelKey,
  observeWindow,
  observedCharsPerToken,
  openTurn,
  sampleRate,
  turnAverage,
  updateRate,
  type CalibrationMap,
  type RateInput,
  type RateState,
  type Turn,
} from "./lib/rate.ts"
import { planSegments, type PlanResult, type PlanStatus } from "./lib/plan.ts"
import { pushTurn, statsLines } from "./lib/stats.ts"
import { cacheHit, sumTokens, ZERO_TOKENS, type Tokens } from "./lib/tokens.ts"
import {
  LEDGER_INITIAL,
  lastRequest,
  recordTurns,
  usageLines,
  type Ledger,
  type TurnEntry,
} from "./lib/usage.ts"

type Ctx = Plugin.Context
type Theme = Ctx["theme"]

type Step = {
  providerID: string
  modelID: string
  variant?: string
  tokens: Tokens
}

/** Where a live Status publishes its kill switch for the next plugin setup. */
type Heart = { retire?: () => void }

/** Registry key on globalThis; STATE_VERSION must change with the entry shape. */
const INSTANCE_KEY = "__opencode_pulsebar__"
const STATE_VERSION = "pulsebar/1"

/** Shape of the speed segment when its own computation is broken. */
const IDLE_RATE = fmtRate(0, "idle")

/** Layout for the case where even the planner broke: required segments only. */
const MIN_LAYOUT: PlanResult = {
  dir: false,
  branch: false,
  diff: false,
  time: false,
  tokens: false,
  cache: false,
  limit: false,
  meterWidth: 8,
}

/**
 * Theme palette v2. All colors come from the host theme tokens with fallbacks,
 * so the bar follows any theme and never references colors a theme lacks.
 */
function palette(theme?: Theme) {
  const text = theme?.text
  const feedback = text?.feedback
  const hue = theme?.hue
  return {
    base: text?.base,
    muted: text?.muted ?? text?.faint ?? text?.base,
    faint: text?.faint ?? text?.muted ?? text?.base,
    primary: text?.action?.primary?.base ?? hue?.interactive?.[500] ?? hue?.accent?.[500] ?? text?.base,
    info: feedback?.info?.base ?? hue?.accent?.[500] ?? text?.base,
    success: feedback?.success?.base ?? text?.base,
    warning: feedback?.warning?.base ?? text?.base,
    error: feedback?.error?.base ?? text?.base,
  }
}

function Status(props: { ctx: Ctx; heart: Heart; onDisabled: () => void }) {
  // ------------------------------------------------------------- resilience
  // A segment whose computation throws is hidden and counted; enough recent
  // failures take the whole bar down (policy in src/lib/guard.ts). The failure
  // log is non-reactive so counting cannot invalidate the failing memo.
  const [panelDown, setPanelDown] = createSignal(false)
  const [dead, setDead] = createSignal(false)
  let guard: Failure[] = []
  const noteFailure = (name: string, error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error)
    if (reasonFor(guard, name) === undefined) console.error(`[pulsebar] segment "${name}" failed: ${reason}`)
    guard = recordFailure(guard, { name, at: Date.now(), reason })
    if (isDown(guard)) setPanelDown(true)
  }
  const run = <T,>(name: string, compute: () => T): T | undefined => {
    try {
      return compute()
    } catch (error) {
      noteFailure(name, error)
      return undefined
    }
  }
  // Solid evaluates memos eagerly and can update them independently of plan.
  // Catch at the source so all consumers share one result and one failure.
  const guarded = <T,>(name: string, compute: () => T) => createMemo(() => run(name, compute))
  const colors = guarded("theme", () => palette(props.ctx.theme))
  const theme = () => colors() ?? palette()
  const dims = run("layout", useTerminalDimensions)
  const width = guarded("layout", () => dims?.().width)
  const location = guarded("location", () => props.ctx.location ?? props.ctx.data.location.default())

  // Adaptive tick: 4 Hz while a turn streams, 1 Hz when idle. The interval is
  // rebuilt on every busy/idle edge and stops for good when the panel is down
  // or a hot reload retired this instance.
  const [now, setNow] = createSignal(Date.now())
  let diffAt = 0
  let wasBusy = false
  const tick = () => {
    try {
      const stamp = Date.now()
      const active = busyActive()
      advance(stamp, active)
      setNow(stamp)
      // Diff stats: every 5 seconds, plus immediately when a turn finishes.
      if (stamp - diffAt >= 5_000 || (wasBusy && !active)) {
        diffAt = stamp
        void refreshDiff()
      }
      wasBusy = active
    } catch (error) {
      noteFailure("tick", error)
    }
  }
  createEffect(() => {
    if (dead() || panelDown()) return
    const timer = setInterval(tick, tickIntervalMs(busyActive()))
    onCleanup(() => clearInterval(timer))
  })

  const sessionID = guarded("route", () => {
    const route = props.ctx.ui.router.current()
    return route?.type === "session" ? route.sessionID : undefined
  })

  const session = guarded("session", () => {
    const value = sessionID()
    return value ? props.ctx.data.session.get(value) : undefined
  })
  const created = guarded("elapsed", () => session()?.time.created)
  const tokens = guarded("totals", () => session()?.tokens)
  const messages = guarded("messages", () => {
    const value = sessionID()
    return value ? props.ctx.data.session.message.list(value) : undefined
  })

  // Durable day ledger: persisted by the host, shared between running TUIs.
  // A host without storage (or a store that refuses the key) leaves the panel
  // alive with an in-memory copy — the dialog then shows zeros, no crash.
  let usageStore: readonly [Ledger, (mutate: (draft: Ledger) => void) => Promise<void>] | undefined
  if (typeof props.ctx.storage?.store === "function") {
    try {
      usageStore = props.ctx.storage.store<Ledger>("pulsebar/usage", { initial: LEDGER_INITIAL })
    } catch (error) {
      // Only a real host store refusing this key is a failure; a host that
      // has no storage at all simply never gets here.
      noteFailure("usage", error)
    }
  }

  /** Last assistant step with output — source of the model label and context usage. */
  const step = guarded<Step | undefined>("messages", () => {
    const last = messages()?.findLast((item) => item.type === "assistant" && (item.tokens?.output ?? 0) > 0)
    if (!last || last.type !== "assistant") return undefined
    const tokens = last.tokens
    if (!tokens) return undefined
    return {
      providerID: last.model.providerID,
      modelID: last.model.id,
      variant: last.model.variant,
      tokens: {
        input: tokens.input,
        output: tokens.output,
        reasoning: tokens.reasoning,
        cache: { read: tokens.cache.read, write: tokens.cache.write },
      },
    }
  })

  const model = guarded("model", () => {
    const current = step()
    const loc = location()
    if (!current || !loc) return undefined
    return (props.ctx.data.location.model.list(loc) ?? []).find(
      (item) => item.providerID === current.providerID && (item.modelID === current.modelID || item.id === current.modelID),
    )
  })

  const label = guarded("model", () => {
    const current = step()
    if (!current) return undefined
    const name = model()?.name ?? current.modelID
    const short = name.replace(/\s*\(\d+\)\s*$/, "").split(" ").slice(0, 3).join(" ")
    // A reasoning-depth variant reads as a word ("GPT-5/Extra high"); other
    // variants keep their id, and the always-present "default" adds nothing.
    return fmtModel(short, current.variant)
  })

  // Every segment renders from the start, zeros included: the line keeps its
  // shape instead of re-flowing when the first measurement arrives.
  const context = guarded("context", () => {
    const current = step()
    const used = current ? sumTokens(current.tokens) : 0
    const limit = model()?.limit?.context
    return { used, limit, pct: limit ? Math.min(100, Math.round((used / limit) * 100)) : undefined }
  })

  const totals = guarded("totals", () => {
    const pool = tokens() ?? ZERO_TOKENS
    return { used: sumTokens(pool), cache: cacheHit(pool) }
  })

  const cost = guarded("cost", () => {
    const value = sessionID()
    const direct = value ? props.ctx.data.session.cost(value) : 0
    if (direct > 0) return direct
    const pool = tokens()
    const prices = model()?.cost?.[0]
    if (!pool || !prices) return 0
    return (
      (pool.input * prices.input +
        pool.output * prices.output +
        pool.cache.read * prices.cache.read +
        pool.cache.write * prices.cache.write) /
      1_000_000
    )
  })

  // Host events carry "idle" | "retry" | "busy"; the retry flag is held here.
  const [retryAt, setRetryAt] = createSignal(0)
  const stopStatus = run("status", () =>
    props.ctx.data.on("session.status", (event) => {
      run("status", () => {
        const value = sessionID()
        if (!value || event.data.sessionID !== value) return
        setRetryAt(event.data.status?.type === "retry" ? Date.now() : 0)
      })
    }),
  )
  if (stopStatus) onCleanup(() => run("status", stopStatus))

  const busy = guarded<PlanStatus>("status", () => {
    const value = sessionID()
    if (!value) return undefined
    if (props.ctx.data.session.status(value) !== "running") return "idle"
    return retryAt() > 0 ? "retry" : "busy"
  })

  const busyActive = createMemo(() => busy() === "busy" || busy() === "retry")

  // ------------------------------------------------------------------ speed
  // Live estimate while streaming, the average of the turn once it settles.
  // All the maths is in src/lib/rate.ts; this only moves data around.
  const [rateValue, setRateValue] = createSignal<RateState>(INITIAL_RATE)
  const [calibration, setCalibration] = createSignal<CalibrationMap>({})

  let chars = 0 // characters since the sampling window opened
  let stepChars = 0 // characters since the last calibrated step
  let windowAt = Date.now()
  let activeTurn: Turn | undefined
  let calibratedStep = ""

  /**
   * Whether a turn is being measured. `turnOutput` reads it so a turn cannot
   * claim steps that were created before we noticed it.
   */
  const [measuring, setMeasuring] = createSignal(false)

  /** Key of the model we are talking to; unknown yet means the default ratio. */
  const currentKey = () => {
    const current = step()
    return current ? modelKey(current.providerID, current.modelID, current.variant) : undefined
  }
  const ratio = () => {
    const key = currentKey()
    return key ? charsPerTokenFor(calibration(), key) : CHARS_PER_TOKEN
  }

  /** Close the sampling window: feeds the instant rate and the turn's active time. */
  const closeWindow = (stamp: number) => {
    const inWindow = chars
    chars = 0
    const instant = sampleRate(inWindow, (stamp - windowAt) / 1000, ratio())
    if (activeTurn) activeTurn = observeWindow(activeTurn, windowAt, stamp, inWindow)
    windowAt = stamp
    return instant
  }

  const openTurnIfNeeded = (stamp: number) => {
    if (activeTurn) return
    activeTurn = openTurn(stamp)
    setMeasuring(true)
  }

  /** Turn averages of this session, newest last: the window the dialog reads. */
  const [turns, setTurns] = createSignal<number[]>([])

  /**
   * Fold this session's completed steps into the day ledger. The watermark in
   * the ledger keeps a step counted once even when two TUIs settle it or the
   * same settle runs twice; steps without a completion time (aborted) carry no
   * day to attribute and are skipped. Runs inside the settle, so a throw lands
   * in the tick's or the edge effect's guard, not on the user.
   */
  const recordUsage = (stamp: number) => {
    const id = sessionID()
    if (!id || !usageStore) return
    const entries: TurnEntry[] = []
    for (const message of messages() ?? []) {
      if (message.type !== "assistant") continue
      const completed = message.time?.completed
      const tokens = message.tokens
      if (completed === undefined || !tokens) continue
      entries.push({
        id: String(message.id),
        time: Number(completed),
        tokens: {
          input: tokens.input,
          output: tokens.output,
          reasoning: tokens.reasoning,
          cache: { read: tokens.cache.read, write: tokens.cache.write },
        },
        cost: message.cost ?? 0,
      })
    }
    // Idle settles keep calling this every second: when the fold is a no-op
    // the shared draft already holds the watermark, so skip the write entirely.
    const current = usageStore[0]
    if (recordTurns(current, id, entries, stamp) === current) return
    // The mutation runs against the shared draft, so the watermark check and
    // the write are one atomic step across every TUI writing this key; a draft
    // another TUI already brought up to date stays untouched.
    void usageStore[1]((draft) => {
      const next = recordTurns(draft, id, entries, stamp)
      if (next !== draft) Object.assign(draft, next)
    }).catch((error) => noteFailure("usage", error))
  }

  /** Turn over: measure its average, excluding every pause spent on tools. */
  const settledInput = (stamp: number, instant: number) => {
    const turn = activeTurn
    if (!turn) return { now: stamp, instant, active: false } satisfies RateInput
    // Read the usage of the finished turn before its window is closed.
    const output = turnOutput() ?? 0
    const average = turnAverage(turn, output, ratio())
    activeTurn = undefined
    setMeasuring(false)
    if (average !== undefined) setTurns((prev) => pushTurn(prev, average))
    recordUsage(stamp)
    return { now: stamp, instant, active: false, average, turnEnded: average !== undefined } satisfies RateInput
  }

  /** One sampling step of the speed segment: window → turn → phase. */
  const advance = (stamp: number, active: boolean) => {
    const instant = closeWindow(stamp)
    if (active) {
      openTurnIfNeeded(stamp)
      setRateValue((prev) => updateRate(prev, { now: stamp, instant, active: true }))
      return
    }
    setRateValue((prev) => updateRate(prev, settledInput(stamp, instant)))
  }

  /**
   * Output tokens reported for the current turn: every assistant step after
   * the last user message. Anchored on the message list, not on the clock, so
   * a step that was created before we noticed the turn is not lost.
   */
  const turnOutput = guarded("messages", () => {
    if (!measuring()) return 0
    const list = messages() ?? []
    let from = 0
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].type === "user") {
        from = i + 1
        break
      }
    }
    let total = 0
    for (let i = from; i < list.length; i++) {
      const item = list[i]
      if (item.type === "assistant") total += item.tokens?.output ?? 0
    }
    return total
  })

  // Handle both edges together. Only a session change discards history, and
  // entering an already running session starts a turn before the first tick.
  createEffect(
    on([sessionID, busyActive], ([id, active], previous) => {
      try {
        const stamp = Date.now()
        if (!previous || id !== previous[0]) {
          activeTurn = undefined
          chars = 0
          stepChars = 0
          windowAt = stamp
          setMeasuring(false)
          setTurns([])
          setRateValue(INITIAL_RATE)
          if (!active) return
        }
        advance(stamp, active)
      } catch (error) {
        noteFailure("status", error)
      }
    }),
  )

  // Calibration: each completed step compares the characters it streamed with
  // the tokens the provider says it produced, per model/variant.
  const completedStep = guarded("calibration", () => {
    const last = messages()?.findLast(
      (item) => item.type === "assistant" && (item.tokens?.output ?? 0) > 0 && !!item.time?.completed,
    )
    return last && last.type === "assistant" ? last : undefined
  })

  createEffect(() => {
    try {
      const done = completedStep()
      if (!done) return
      const id = `${done.id ?? ""}`
      if (id && id === calibratedStep) return
      calibratedStep = id
      const measured = stepChars
      stepChars = 0
      const output = done.tokens?.output ?? 0
      if (observedCharsPerToken(measured, output) === undefined) return
      const key = modelKey(done.model.providerID, done.model.id, done.model.variant)
      setCalibration((prev) => calibrateFor(prev, key, measured, output))
    } catch (error) {
      noteFailure("calibration", error)
    }
  })

  // A completed step must reach the ledger even when no busy→idle edge was
  // seen (the bar mounted mid-session, or the settle raced the status flip).
  // The watermark makes every repeated fold a no-op, so firing on each
  // completion edge is safe.
  createEffect(
    on(completedStep, (done) => {
      try {
        if (done) recordUsage(Date.now())
      } catch (error) {
        noteFailure("usage", error)
      }
    }),
  )

  const stopDelta = run("delta", () =>
    props.ctx.data.on("session.text.delta", (event) => {
      run("delta", () => {
        const value = sessionID()
        if (!value || event.data.sessionID !== value) return
        const length = event.data.delta.length
        chars += length
        stepChars += length
      })
    }),
  )
  if (stopDelta) onCleanup(() => run("delta", stopDelta))

  const rate = createMemo(() => rateValue())

  const branch = guarded("branch", () => {
    const loc = location()
    return loc ? props.ctx.data.location.vcs.info(loc)?.branch?.current : undefined
  })
  const directoryPath = guarded("folder", () => location()?.directory)

  // Uncommitted changes as +N −N, read from the host's VCS status — the git
  // binary is never spawned from the TUI.
  const [diff, setDiff] = createSignal<{ add: number; del: number } | null>(null)
  let diffBusy = false
  const refreshDiff = async () => {
    if (diffBusy) return
    const dir = directoryPath()
    if (!dir) {
      // No repository, or the path read failed (already counted by `run`):
      // there is nothing to show, so a stale +N −N must not linger on the bar.
      setDiff(null)
      return
    }
    diffBusy = true
    // An answer that arrives after this request lost its reason — the directory
    // changed, or the bar stopped — describes no bar: it shows nothing and, for a
    // rejection, counts no failure. The next refresh reads the current path again.
    const stale = () => dead() || panelDown() || directoryPath() !== dir
    try {
      const files = (await props.ctx.client.vcs.status({ location: { directory: dir } }))?.data ?? []
      if (stale()) return
      let add = 0
      let del = 0
      for (const file of files) {
        add += file.additions
        del += file.deletions
      }
      setDiff(add + del > 0 ? { add, del } : null)
    } catch (error) {
      if (stale()) return
      setDiff(null)
      noteFailure("diff", error)
    } finally {
      diffBusy = false
    }
  }

  const directory = guarded("folder", () => {
    const value = directoryPath()
    if (!value) return undefined
    const parts = value.split(/[\\/]/).filter(Boolean)
    return parts[parts.length - 1]
  })

  // Rendered text is computed once here and reused for both width planning and
  // drawing, so layout and pixels can never disagree. Every host-backed value
  // runs behind `run`: a throw hides just that segment — the fallback keeps the
  // line's shape — and counts toward the panel shutdown.
  const plan = createMemo(() => {
    const ctxValue = context() ?? { used: 0, limit: undefined, pct: undefined }
    const totalsValue = totals() ?? { used: 0, cache: 0 }
    const changes = diff()
    const amount = cost() ?? 0
    const texts = {
      name: label() ?? "",
      dirName: directory(),
      branchName: branch(),
      elapsed: run("elapsed", () => duration(now() - (created() ?? now()))) ?? "0s",
      spent: run("cost", () => money(amount)) ?? "$0.00",
      rateShown: run("rate", () => fmtRate(rate().value, rate().phase)) ?? IDLE_RATE,
      ctxPct: ctxValue.pct,
      ctxPctText: ctxValue.pct === undefined ? compact(ctxValue.used) : `${field(ctxValue.pct, 3)}%`,
      ctxLimitText: ctxValue.limit ? `${compact(ctxValue.used)}/${compact(ctxValue.limit)}` : "",
      diffText: changes ? `+${compact(changes.add)} −${compact(changes.del)}` : "",
      cachePctText: `${field(totalsValue.cache, 3)}%`,
      tokensText: compact(totalsValue.used),
    }
    const status = busy()
    const layout =
      run("layout", () =>
        planSegments({
          cols: Math.max(0, (width() ?? 0) - 4),
          name: texts.name,
          status,
          ctxPctText: texts.ctxPctText,
          ctxLimitText: texts.ctxLimitText,
          rateShown: texts.rateShown,
          spent: texts.spent,
          elapsed: texts.elapsed,
          diffText: texts.diffText,
          branchName: texts.branchName,
          dirName: texts.dirName,
          tokensText: texts.tokensText,
          cachePctText: texts.cachePctText,
        }),
      ) ?? MIN_LAYOUT
    return { ...layout, texts, totals: totalsValue, rate: rate(), status, hasCost: amount > 0 }
  })

  const pctColor = (pct?: number) => {
    if (pct === undefined) return theme().muted
    if (pct >= 85) return theme().error
    if (pct >= 60) return theme().warning
    return theme().success
  }

  // Live estimates are the loudest, a settled average is information, an idle
  // zero is deliberately dim.
  const rateColor = () => {
    const phase = rate().phase
    if (phase === "live") return theme().base
    if (phase === "settled") return theme().muted
    return theme().faint
  }

  // ------------------------------------------------------------- statistics
  const tell = (message: string) => run("toast", () => props.ctx.ui.toast.show({ message, variant: "info" }))

  /**
   * The session's speed window in a host dialog. Guarded: a host without the
   * dialog API, or a dialog that fails, degrades to a toast — the bar itself
   * keeps rendering.
   */
  const openStats = () => {
    const message = statsLines(turns(), rate()).join("\n")
    try {
      void props.ctx.ui.dialog.alert({ title: "Token speed", message }).catch(() => tell(message))
    } catch {
      tell(message)
    }
  }

  /**
   * Tokens of the last request, this session and the ledger periods in a
   * dialog. Same degradation as /pulsebar: a broken read shows zero-shaped
   * rows, a host without the dialog API gets a toast.
   */
  const openUsage = () => {
    let message: string
    try {
      const request = lastRequest(
        (messages() ?? []).map((m) => ({
          type: m.type,
          tokens: m.type === "assistant" ? m.tokens : undefined,
          cost: m.type === "assistant" ? m.cost ?? 0 : 0,
        })),
      )
      message = usageLines(usageStore?.[0], Date.now(), request, {
        tokens: tokens() ?? ZERO_TOKENS,
        cost: cost() ?? 0,
      }).join("\n")
    } catch (error) {
      noteFailure("usage", error)
      message = usageLines(undefined, Date.now(), undefined, { tokens: ZERO_TOKENS, cost: 0 }).join("\n")
    }
    try {
      void props.ctx.ui.dialog.alert({ title: "Token usage", message }).catch(() => tell(message))
    } catch {
      tell(message)
    }
  }

  // `/pulsebar` is the keyboard path to the same numbers; clicking the ⚡
  // segment is the mouse path.
  run("keymap", () =>
    props.ctx.keymap.layer(() => ({
      // Slash completion runs outside the default base input mode.
      mode: "global",
      commands: [
        {
          id: "pulsebar.speed",
          title: "Show token speed statistics",
          group: "pulsebar",
          slash: { name: "pulsebar" },
          run: openStats,
        },
        {
          id: "pulsebar.usage",
          title: "Show token usage statistics",
          group: "pulsebar",
          slash: { name: "tokens" },
          run: openUsage,
        },
      ],
    })),
  )

  // A hot reload retires this instance from the outside (see Plugin.define):
  // the line unmounts and the tick effect above stops its interval.
  props.heart.retire = () => setDead(true)

  // Enough recent failures: every reason was logged when it happened; now the
  // bar stops its timers and hands the footer slot back to the host.
  createEffect(() => {
    if (!panelDown()) return
    console.error(`[pulsebar] disabled after ${FAILURE_LIMIT} segment failures within 5 minutes`)
    props.onDisabled()
  })

  return (
    <Show when={!dead() && !panelDown() && sessionID()}>
      <box width="100%" flexShrink={0} flexDirection="row" gap={1} paddingLeft={2} paddingRight={2}>
        <Show when={plan().texts.name}>
          <text fg={theme().primary}>[{plan().texts.name}]</text>
        </Show>
        <Show when={plan().status === "busy"}>
          <text fg={theme().primary}>●</text>
        </Show>
        <Show when={plan().status === "retry"}>
          <text fg={theme().warning}>● retry</text>
        </Show>
        <Show when={plan().dir && plan().texts.dirName}>
          <text fg={theme().muted}>
            <span style={{ fg: theme().warning }}>📁 </span>
            {plan().texts.dirName}
          </text>
        </Show>
        <Show when={plan().branch && plan().texts.branchName}>
          <text fg={theme().base}>
            <span style={{ fg: theme().success }}>⎇ </span>
            {plan().texts.branchName}
          </text>
        </Show>
        <text fg={pctColor(plan().texts.ctxPct)}>
          <span style={{ fg: pctColor(plan().texts.ctxPct) }}>{meter(plan().texts.ctxPct ?? 0, plan().meterWidth)}</span>
          <span style={{ fg: theme().muted }}>
            {" "}
            {plan().texts.ctxPctText}
            {plan().limit && plan().texts.ctxLimitText ? ` ${plan().texts.ctxLimitText}` : ""}
          </span>
        </text>
        {/* Click the speed slot to read the window it comes from. */}
        <text fg={rateColor()} onMouseUp={openStats}>
          <span style={{ fg: theme().info }}>⚡ </span>
          {plan().texts.rateShown}
        </text>
        <Show when={plan().diff}>
          {(() => {
            const changes = diff()
            if (!changes) return null
            return (
              <text>
                <span style={{ fg: theme().success }}>+{compact(changes.add)}</span>
                <span style={{ fg: theme().muted }}> </span>
                <span style={{ fg: theme().error }}>−{compact(changes.del)}</span>
              </text>
            )
          })()}
        </Show>
        {/* Click the token count to read where the tokens went. */}
        <Show when={plan().tokens}>
          <text fg={plan().totals.used > 0 ? theme().muted : theme().faint} onMouseUp={openUsage}>
            {plan().texts.tokensText} tok
          </text>
        </Show>
        <Show when={plan().cache}>
          <text fg={plan().totals.cache > 0 ? theme().muted : theme().faint}>
            <span style={{ fg: theme().info }}>cache </span>
            {plan().texts.cachePctText}
          </text>
        </Show>
        <box flexGrow={1} />
        <Show when={plan().time}>
          <text fg={theme().muted}>⏱ {plan().texts.elapsed}</text>
        </Show>
        <text fg={plan().hasCost ? theme().success : theme().muted}>{plan().texts.spent}</text>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "pulsebar",
  setup(context) {
    // One bar per host process: a hot reload runs this setup again without
    // unmounting the old bar, so the previous instance is retired (line and
    // timers) synchronously before this one claims the slot. The registry
    // lives on globalThis because module state is re-created on every reload.
    const store = globalThis as unknown as InstanceStore
    const heart: Heart = {}
    let claimSlot: (() => void) | undefined
    let removed = false
    const remove = () => {
      if (removed) return
      removed = true
      heart.retire?.()
      claimSlot?.()
    }
    const token = claimInstance(store, INSTANCE_KEY, STATE_VERSION, remove)
    claimSlot = context.ui.slot({
      append: "app",
      render: () => <Status ctx={context} heart={heart} onDisabled={remove} />,
    })
    // A synchronous render can reach the failure limit before slot() returns.
    if (removed) claimSlot()
    return () => {
      releaseInstance(store, INSTANCE_KEY, token)
      remove()
    }
  },
})
