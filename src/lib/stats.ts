/**
 * Speed statistics over the turns of a session: the window that keeps them,
 * the figures computed from it, and the text a dialog shows. Pure functions —
 * the window is passed in and a new one is returned, so the caller owns the
 * state and the tests stay deterministic.
 */
import { field, rateMark } from "./format.ts"
import type { RatePhase } from "./rate.ts"

/** How many finished turns a figure is computed over. */
export const STATS_WINDOW = 20

/**
 * Record one finished turn. Anything that cannot be a speed (zero, negative,
 * NaN, Infinity) is dropped instead of poisoning the window, and the oldest
 * turn falls out when the window is full. Returns a new array.
 */
export function pushTurn(window: readonly number[], value: number, size: number = STATS_WINDOW): number[] {
  if (!Number.isFinite(value) || value <= 0) return [...window]
  return [...window, value].slice(-Math.max(1, Math.floor(size)))
}

export type SpeedStats = {
  /** Turns measured in the window. */
  count: number
  avg: number
  /** Median: the nearest rank at 50%. */
  p50: number
  /** The nearest rank at 95% — a spike shows here, not in the median. */
  p95: number
  min: number
  max: number
}

/**
 * Figures for the window, or `undefined` when nothing was measured.
 *
 * Percentiles use the nearest rank (`ceil(p · n)`, 1-based): with a handful of
 * turns there is no population to interpolate between, and a rank always names
 * a turn that really happened. An even window therefore reports the lower of
 * its two middle values.
 */
export function speedStats(window: readonly number[]): SpeedStats | undefined {
  if (window.length === 0) return undefined
  const sorted = [...window].sort((a, b) => a - b)
  const rank = (part: number) => sorted[Math.min(sorted.length - 1, Math.ceil(part * sorted.length) - 1)]
  const total = sorted.reduce((sum, value) => sum + value, 0)
  return {
    count: sorted.length,
    avg: total / sorted.length,
    p50: rank(0.5),
    p95: rank(0.95),
    min: sorted[0],
    max: sorted[sorted.length - 1],
  }
}

const BLOCKS = "▁▂▃▄▅▆▇█"

/**
 * One block per turn, scaled between the window's own low and high — a shape
 * of the session, not an axis. A window that never moves is a flat line, which
 * is the honest reading of "one turn" or "every turn the same".
 */
export function sparkline(window: readonly number[]): string {
  if (window.length === 0) return ""
  const low = Math.min(...window)
  const high = Math.max(...window)
  if (low === high) return BLOCKS[3].repeat(window.length)
  const steps = BLOCKS.length - 1
  return window.map((value) => BLOCKS[Math.round(((value - low) / (high - low)) * steps)]).join("")
}

/**
 * The dialog body: the number on the bar, the window's figures, and the shape
 * of the session. Aligned so the digits form columns.
 */
export function statsLines(
  window: readonly number[],
  current: { value: number; phase: RatePhase },
  size: number = STATS_WINDOW,
): string[] {
  const stats = speedStats(window)
  if (!stats) return ["No finished turns measured yet."]
  const line = (label: string, value: number, phase: RatePhase) =>
    `${label.padEnd(6)}${rateMark(value, phase)}${field(Math.max(0, Math.round(value)), 4)} t/s`
  return [
    line("now", current.value, current.phase),
    line("avg", stats.avg, "idle"),
    line("p50", stats.p50, "idle"),
    line("p95", stats.p95, "idle"),
    `turns ${field(stats.count, 2)} of ${size}`,
    sparkline(window),
  ]
}
