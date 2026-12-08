/** @jsxImportSource @opentui/solid */
import { createEffect, createMemo, createSignal, onCleanup, Show } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import { Plugin } from "@opencode/plugin/tui"
import { compact, duration, field, fmtRate, meter, money } from "./lib/format.ts"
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
import { planSegments } from "./lib/plan.ts"
import { pushTurn, statsLines } from "./lib/stats.ts"
import { cacheHit, sumTokens, ZERO_TOKENS, type Tokens } from "./lib/tokens.ts"

type Ctx = Plugin.Context
type Theme = Ctx["theme"]

type Step = {
  providerID: string
  modelID: string
  variant?: string
  tokens: Tokens
  time: { created: number; completed?: number }
}

/**
 * Theme palette v2. All colors come from the host theme tokens with fallbacks,
 * so the bar follows any theme and never references colors a theme lacks.
 */
function palette(theme: Theme) {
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

function Status(props: { ctx: Ctx }) {
  const theme = () => palette(props.ctx.theme)
  const dims = useTerminalDimensions()
  const location = () => props.ctx.location ?? props.ctx.data.location.default()

  // One-second tick: feeds the speed estimator, the elapsed clock and the
  // uncommitted-diff refresh.
  const [now, setNow] = createSignal(Date.now())
  let diffAt = 0
  let wasBusy = false
  const timer = setInterval(() => {
    const stamp = Date.now()
    advance(stamp, busy() === "busy" || busy() === "retry")
    setNow(stamp)
    // Diff stats: every 5 seconds, plus immediately when a turn finishes.
    if (stamp - diffAt >= 5_000 || (wasBusy && !busyActive())) {
      diffAt = stamp
      void refreshDiff()
    }
    wasBusy = busyActive()
  }, 1000)
  onCleanup(() => clearInterval(timer))

  const sessionID = createMemo(() => {
    const route = props.ctx.ui.router.current()
    return route?.type === "session" ? route.sessionID : undefined
  })

  const session = createMemo(() => {
    const value = sessionID()
    return value ? props.ctx.data.session.get(value) : undefined
  })

  /** Last assistant step with output — source of the model label and context usage. */
  const step = createMemo<Step | undefined>(() => {
    const value = sessionID()
    if (!value) return undefined
    const messages = props.ctx.data.session.message.list(value) ?? []
    const last = messages.findLast((item) => item.type === "assistant" && (item.tokens?.output ?? 0) > 0)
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
      time: last.time,
    }
  })

  const model = createMemo(() => {
    const current = step()
    if (!current) return undefined
    return (props.ctx.data.location.model.list(location()) ?? []).find(
      (item) => item.providerID === current.providerID && (item.modelID === current.modelID || item.id === current.modelID),
    )
  })

  const label = createMemo(() => {
    const current = step()
    if (!current) return undefined
    const name = model()?.name ?? current.modelID
    const short = name.replace(/\s*\(\d+\)\s*$/, "").split(" ").slice(0, 3).join(" ")
    // The host reports variant "default" always — it adds nothing to the label.
    const variant = current.variant && current.variant !== "default" ? current.variant : undefined
    return variant ? `${short}/${variant}` : short
  })

  // Every segment renders from the start, zeros included: the line keeps its
  // shape instead of re-flowing when the first measurement arrives.
  const context = createMemo(() => {
    const current = step()
    const used = current ? sumTokens(current.tokens) : 0
    const limit = model()?.limit?.context
    return { used, limit, pct: limit ? Math.min(100, Math.round((used / limit) * 100)) : undefined }
  })

  const totals = createMemo(() => {
    const tokens = session()?.tokens ?? ZERO_TOKENS
    return { used: sumTokens(tokens), cache: cacheHit(tokens) }
  })

  const cost = createMemo(() => {
    const value = sessionID()
    const direct = value ? props.ctx.data.session.cost(value) : 0
    if (direct > 0) return direct
    const tokens = session()?.tokens
    const prices = model()?.cost?.[0]
    if (!tokens || !prices) return 0
    return (
      (tokens.input * prices.input +
        tokens.output * prices.output +
        tokens.cache.read * prices.cache.read +
        tokens.cache.write * prices.cache.write) /
      1_000_000
    )
  })

  // Host events carry "idle" | "retry" | "busy"; the retry flag is held here.
  const [retryAt, setRetryAt] = createSignal(0)
  const stopStatus = props.ctx.data.on("session.status", (event) => {
    const value = sessionID()
    if (!value || event.data.sessionID !== value) return
    setRetryAt(event.data.status?.type === "retry" ? Date.now() : 0)
  })
  onCleanup(() => stopStatus())

  const busy = createMemo(() => {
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
  let wasActive = false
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

  /** Turn over: measure its average, excluding every pause spent on tools. */
  const settledInput = (stamp: number, instant: number) => {
    const turn = activeTurn
    if (!turn) return { now: stamp, instant, active: false } satisfies RateInput
    // Read the usage of the finished turn before its window is closed.
    const output = turnOutput()
    const average = turnAverage(turn, output, ratio())
    activeTurn = undefined
    setMeasuring(false)
    if (average !== undefined) setTurns((prev) => pushTurn(prev, average))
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
  const turnOutput = createMemo(() => {
    const value = sessionID()
    if (value === undefined || !measuring()) return 0
    const messages = props.ctx.data.session.message.list(value) ?? []
    let from = 0
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].type === "user") {
        from = i + 1
        break
      }
    }
    let total = 0
    for (let i = from; i < messages.length; i++) {
      const item = messages[i]
      if (item.type === "assistant") total += item.tokens?.output ?? 0
    }
    return total
  })

  // Turn boundaries: react to the status edge right away, so a turn that ends
  // between two ticks is not rounded up to the next one.
  createEffect(() => {
    const active = busyActive()
    if (active === wasActive) return
    wasActive = active
    advance(Date.now(), active)
  })

  // Calibration: each completed step compares the characters it streamed with
  // the tokens the provider says it produced, per model/variant.
  const completedStep = createMemo(() => {
    const value = sessionID()
    if (!value) return undefined
    const messages = props.ctx.data.session.message.list(value) ?? []
    const last = messages.findLast(
      (item) => item.type === "assistant" && (item.tokens?.output ?? 0) > 0 && !!item.time?.completed,
    )
    return last && last.type === "assistant" ? last : undefined
  })

  createEffect(() => {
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
  })

  // A different session is a different measurement: show zeros, keep learning.
  createEffect(() => {
    sessionID()
    activeTurn = undefined
    chars = 0
    stepChars = 0
    windowAt = Date.now()
    wasActive = busyActive()
    setMeasuring(false)
    setTurns([])
    setRateValue(INITIAL_RATE)
  })

  const stopDelta = props.ctx.data.on("session.text.delta", (event) => {
    const value = sessionID()
    if (!value || event.data.sessionID !== value) return
    chars += event.data.delta.length
    stepChars += event.data.delta.length
  })
  onCleanup(() => stopDelta())

  const rate = createMemo(() => rateValue())

  const branch = createMemo(() => props.ctx.data.location.vcs.info(location())?.branch?.current)

  // Uncommitted changes as +N −N, read from the host's VCS status — the git
  // binary is never spawned from the TUI.
  const [diff, setDiff] = createSignal<{ add: number; del: number } | null>(null)
  let diffBusy = false
  const refreshDiff = async () => {
    const dir = location()?.directory
    if (!dir || diffBusy) return
    diffBusy = true
    try {
      const files = (await props.ctx.client.vcs.status({ location: { directory: dir } }))?.data ?? []
      let add = 0
      let del = 0
      for (const file of files) {
        add += file.additions
        del += file.deletions
      }
      setDiff(add + del > 0 ? { add, del } : null)
    } catch {
      setDiff(null)
    } finally {
      diffBusy = false
    }
  }

  const directory = createMemo(() => {
    const value = location()?.directory
    if (!value) return undefined
    const parts = value.split(/[\\/]/).filter(Boolean)
    return parts[parts.length - 1]
  })

  // Rendered text is computed once here and reused for both width planning and
  // drawing, so layout and pixels can never disagree.
  const plan = createMemo(() => {
    const ctxValue = context()
    const totalsValue = totals()
    const changes = diff()
    const texts = {
      name: label() ?? "",
      dirName: directory(),
      branchName: branch(),
      elapsed: duration(now() - (session()?.time.created ?? now())),
      spent: money(cost()),
      rateShown: fmtRate(rate().value, rate().phase),
      ctxPct: ctxValue.pct,
      ctxPctText: ctxValue.pct === undefined ? compact(ctxValue.used) : `${field(ctxValue.pct, 3)}%`,
      ctxLimitText: ctxValue.limit ? `${compact(ctxValue.used)}/${compact(ctxValue.limit)}` : "",
      diffText: changes ? `+${compact(changes.add)} −${compact(changes.del)}` : "",
      cachePctText: `${field(totalsValue.cache, 3)}%`,
      tokensText: compact(totalsValue.used),
    }
    const layout = planSegments({
      cols: Math.max(0, dims().width - 4),
      name: texts.name,
      status: busy(),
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
    })
    return { ...layout, texts, totals: totalsValue, rate: rate() }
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
  const tell = (message: string) => props.ctx.ui.toast.show({ message, variant: "info" })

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

  // `/pulsebar` is the keyboard path to the same numbers; clicking the ⚡
  // segment is the mouse path.
  props.ctx.keymap.layer(() => ({
    commands: [
      {
        id: "pulsebar.speed",
        title: "Show token speed statistics",
        group: "pulsebar",
        slash: { name: "pulsebar" },
        run: openStats,
      },
    ],
  }))

  return (
    <Show when={session()}>
      <box width="100%" flexShrink={0} flexDirection="row" gap={1} paddingLeft={2} paddingRight={2}>
        <Show when={plan().texts.name}>
          <text fg={theme().primary}>[{plan().texts.name}]</text>
        </Show>
        <Show when={busy() === "busy"}>
          <text fg={theme().primary}>●</text>
        </Show>
        <Show when={busy() === "retry"}>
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
        <Show when={plan().tokens}>
          <text fg={plan().totals.used > 0 ? theme().muted : theme().faint}>{plan().texts.tokensText} tok</text>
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
        <text fg={cost() > 0 ? theme().success : theme().muted}>{plan().texts.spent}</text>
      </box>
    </Show>
  )
}

export default Plugin.define({
  id: "pulsebar",
  setup(context) {
    const claim = context.ui.slot({
      append: "app",
      render: () => <Status ctx={context} />,
    })
    return () => claim()
  },
})
