/**
 * Token-speed estimation. Pure functions only: sampling turns streamed
 * characters into an instant rate, smoothing turns samples into the displayed
 * value, calibration replaces the rough chars-per-token constant with what the
 * model actually produced, and the phase machine decides whether the segment
 * reads as live ("~"), settled ("✓") or dimmed idle.
 */

/** Rough conversion used until a model has been measured at least once. */
export const CHARS_PER_TOKEN = 4

/** Where a model's calibration starts, before any step is measured. */
export const CALIBRATION_START = CHARS_PER_TOKEN

/**
 * Ratios outside this window are a measurement error, not a different model.
 * The window is deliberately wide: code and CJK-heavy answers legitimately
 * land far apart (a hanzi can cost more than one token, a long identifier
 * much less than one).
 */
export const CALIBRATION_MIN = 0.5
export const CALIBRATION_MAX = 20

/** How strongly one measured step pulls the coefficient. */
export const CALIBRATION_ALPHA = 0.4

/** A value below this is considered faded out and rendered dimmed. */
export const LIVE_EPSILON = 0.05

/** How long a settled turn average stays on screen before it fades to idle. */
export const SETTLED_HOLD_MS = 30_000

/** Instant tokens/second from `chars` streamed over the last window. */
export function sampleRate(chars: number, windowSeconds: number, charsPerToken: number = CHARS_PER_TOKEN): number {
  const ratio = Number.isFinite(charsPerToken) && charsPerToken > 0 ? charsPerToken : CHARS_PER_TOKEN
  return chars / Math.max(0.25, windowSeconds) / ratio
}

/**
 * Exponential smoothing. While the session is active (or new characters
 * arrived) the sample pulls the value at 40%; once idle, the value fades out
 * by half each tick instead of snapping to zero — the bar dims, it does not
 * blink.
 */
export function smoothRate(prev: number, instant: number, active: boolean): number {
  if (active || instant > 0) return prev * 0.6 + instant * 0.4
  return prev * 0.5
}

/**
 * Chars per token observed for one completed step, or `undefined` when the
 * step cannot be trusted (no text, no usage report, impossible ratio).
 */
export function observedCharsPerToken(chars: number, tokens: number): number | undefined {
  if (!Number.isFinite(chars) || !Number.isFinite(tokens) || chars <= 0 || tokens <= 0) return undefined
  const ratio = chars / tokens
  if (ratio < CALIBRATION_MIN || ratio > CALIBRATION_MAX) return undefined
  return ratio
}

/** Sliding chars/token: one measured step pulls the coefficient at 40%. */
export function calibrate(prev: number, chars: number, tokens: number): number {
  const observed = observedCharsPerToken(chars, tokens)
  if (observed === undefined) return prev
  return prev * (1 - CALIBRATION_ALPHA) + observed * CALIBRATION_ALPHA
}

/** One coefficient per model/variant — they tokenize very differently. */
export type CalibrationMap = Readonly<Record<string, number>>

/** Calibration key. The host always reports variant "default": it is not a model. */
export function modelKey(providerID: string, modelID: string, variant?: string): string {
  const base = `${providerID}/${modelID}`
  return variant && variant !== "default" ? `${base}/${variant}` : base
}

/** Measured step folded into one key; every other model keeps its coefficient. */
export function calibrateFor(map: CalibrationMap, key: string, chars: number, tokens: number): CalibrationMap {
  return { ...map, [key]: calibrate(map[key] ?? CALIBRATION_START, chars, tokens) }
}

/** Coefficient for a model we may never have measured. */
export function charsPerTokenFor(map: CalibrationMap, key: string): number {
  return map[key] ?? CALIBRATION_START
}

/**
 * One model turn. `activeMs` only adds up the windows that actually carried
 * text, so waiting on a tool (shell, edit, permission prompt) never counts as
 * generation time and cannot deflate the per-turn average.
 */
export type Turn = { startedAt: number; activeMs: number; chars: number }

export function openTurn(now: number): Turn {
  return { startedAt: now, activeMs: 0, chars: 0 }
}

/** Close one sampling window: time counts only when it carried characters. */
export function observeWindow(turn: Turn, from: number, to: number, chars: number): Turn {
  const elapsed = Math.max(0, to - from)
  const counted = chars > 0 ? elapsed : 0
  return {
    startedAt: turn.startedAt,
    activeMs: turn.activeMs + counted,
    chars: turn.chars + Math.max(0, chars),
  }
}

/** Only output observed during this measurement belongs in its numerator. */
export function outputGrowth(
  before: ReadonlyMap<string, number> | undefined,
  after: ReadonlyMap<string, number> | undefined,
  streamedSteps: ReadonlySet<string>,
): number | undefined {
  if (!before || !after) return undefined
  // A partial list can still report a positive subtotal. Fall back to the
  // measured text if even one streamed step is missing from the final list.
  for (const id of streamedSteps) {
    if (!after.has(id)) return undefined
  }
  let total = 0
  for (const [id, count] of after) {
    // Older history may load after a running session becomes visible.
    if (!before.has(id) && !streamedSteps.has(id)) continue
    total += Math.max(0, count - (before.get(id) ?? 0))
  }
  return total
}

/**
 * Average tokens/second for a finished turn. Observed output growth wins;
 * without a usage report the calibrated character count is the fallback.
 */
export function turnAverage(turn: Turn, outputTokens: number | undefined, charsPerToken: number): number | undefined {
  if (!Number.isFinite(turn.activeMs) || turn.activeMs <= 0) return undefined
  const seconds = turn.activeMs / 1000
  const ratio = Number.isFinite(charsPerToken) && charsPerToken > 0 ? charsPerToken : CHARS_PER_TOKEN
  const tokens = outputTokens && outputTokens > 0 ? outputTokens : turn.chars / ratio
  if (!Number.isFinite(tokens) || tokens <= 0) return undefined
  return tokens / seconds
}

/**
 * How the speed segment reads: `live` streams and wears "~", `settled` shows
 * the average of the turn that just finished with "✓", `idle` is a dim zero.
 */
export type RatePhase = "live" | "settled" | "idle"

export type RateState = {
  phase: RatePhase
  /** Tokens per second to display for this phase. */
  value: number
  /** When the current settled phase began (0 while not settled). */
  settledAt: number
  /** Average of the most recent finished turn, kept for later phases. */
  average: number | undefined
}

export const INITIAL_RATE: RateState = { phase: "idle", value: 0, settledAt: 0, average: undefined }

export type RateInput = {
  /** Current timestamp, ms. Passed in: src/lib never reads the clock itself. */
  now: number
  /** Instant rate sampled from the window that just closed. */
  instant: number
  /** Session is generating (busy or retrying). */
  active: boolean
  /** μ of a turn that has just completed, when one did. */
  average?: number
  /** Set together with `average` on the tick a turn ended. */
  turnEnded?: boolean
}

/** One tick of the speed segment: live while streaming, settled after a turn. */
export function updateRate(state: RateState, input: RateInput): RateState {
  // The newest turn's average, kept for the statistics even after it left the
  // screen. Never a display source on its own: only a turn that just ended may
  // put a number on screen, so an aborted stream cannot borrow an older one.
  const average = input.average !== undefined ? input.average : state.average

  // A turn ended and its average is known: the number stops moving right there,
  // which is what "settled" means. A resumed turn wins over this.
  if (!input.active && input.turnEnded && average !== undefined) {
    return { phase: "settled", value: average, settledAt: input.now, average }
  }

  // Streaming, including characters that arrive while the host still says idle.
  // A resumed turn lands here too, so a settled value is replaced by a live one.
  if (input.active || input.instant > 0) {
    return { phase: "live", value: smoothRate(state.value, input.instant, true), settledAt: 0, average }
  }

  // Nothing generating and no turn closed on this tick: fade what is left.
  if (state.phase === "settled") {
    if (input.now - state.settledAt < SETTLED_HOLD_MS) return { ...state, average }
    const value = smoothRate(state.value, 0, false)
    if (value > LIVE_EPSILON) return { phase: "settled", value, settledAt: state.settledAt, average }
    return { ...INITIAL_RATE, average }
  }

  // A live value with no turn behind it (an aborted or stalled stream) only
  // fades out; it never borrows an average from an earlier turn.
  const value = smoothRate(state.value, 0, false)
  if (state.phase === "live" && value > LIVE_EPSILON) return { ...state, value, average }
  return { ...INITIAL_RATE, average }
}
