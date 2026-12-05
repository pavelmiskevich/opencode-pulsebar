/** @jsxImportSource @opentui/solid */
import { createMemo, createSignal, onCleanup, Show } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import { Plugin } from "@opencode/plugin/tui"
import { compact, duration, field, fmtRate, meter, money } from "./lib/format.ts"
import { LIVE_EPSILON, sampleRate, smoothRate } from "./lib/rate.ts"
import { planSegments } from "./lib/plan.ts"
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
  const [live, setLive] = createSignal(0)
  let chars = 0
  let windowAt = Date.now()
  let diffAt = 0
  let wasBusy = false
  const timer = setInterval(() => {
    const stamp = Date.now()
    const instant = sampleRate(chars, (stamp - windowAt) / 1000)
    chars = 0
    windowAt = stamp
    const active = busy() === "busy" || busy() === "retry"
    setLive((prev) => smoothRate(prev, instant, active))
    setNow(stamp)
    // Diff stats: every 5 seconds, plus immediately when a turn finishes.
    if (stamp - diffAt >= 5_000 || (wasBusy && !active)) {
      diffAt = stamp
      void refreshDiff()
    }
    wasBusy = active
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

  const stopDelta = props.ctx.data.on("session.text.delta", (event) => {
    const value = sessionID()
    if (!value || event.data.sessionID !== value) return
    chars += event.data.delta.length
  })
  onCleanup(() => stopDelta())

  const rate = createMemo(() => {
    const value = live()
    const active = busy() === "busy" || busy() === "retry"
    return { value, streaming: active || value > LIVE_EPSILON }
  })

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
      rateShown: fmtRate(rate().value, rate().streaming),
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
        <text fg={plan().rate.value > 0 ? theme().base : theme().faint}>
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
