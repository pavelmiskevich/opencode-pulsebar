/**
 * Failure accounting for the degradation policy. A segment whose computation
 * throws is hidden and counted; FAILURE_LIMIT failures within FAILURE_WINDOW_MS
 * take the whole bar down — a render that throws inside the shared footer slot
 * endangers the entire TUI, not just the plugin. Pure: every stamp is passed
 * in, so tests are deterministic.
 */
export const FAILURE_LIMIT = 3
export const FAILURE_WINDOW_MS = 5 * 60_000

/** Tick pacing: fast enough to feel live while streaming, cheap while idle. */
export const TICK_STREAM_MS = 250
export const TICK_IDLE_MS = 1_000

export type Failure = { name: string; at: number; reason: string }

function recent(item: Failure, now: number): boolean {
  return item.at >= now - FAILURE_WINDOW_MS
}

/** Append a failure, first dropping the entries that fell out of the window. */
export function recordFailure(failures: readonly Failure[], failure: Failure): Failure[] {
  const kept = failures.filter((item) => recent(item, failure.at))
  return [...kept, failure]
}

/** Enough recent failures: the panel must stop its timers and remove its slot. */
export function isDown(failures: readonly Failure[]): boolean {
  return failures.length >= FAILURE_LIMIT
}

/** First reason for this segment within the same window used for shutdown. */
export function reasonFor(failures: readonly Failure[], name: string, now: number): string | undefined {
  return failures.find((item) => item.name === name && recent(item, now))?.reason
}

/** Interval for the adaptive tick: 4 Hz while a turn streams, 1 Hz idle. */
export function tickIntervalMs(busy: boolean): number {
  return busy ? TICK_STREAM_MS : TICK_IDLE_MS
}
