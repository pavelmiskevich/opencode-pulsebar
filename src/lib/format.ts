/**
 * Pure text formatting for the pulse bar. Every formatter is used both to
 * render a segment and to measure its width in the layout planner, so the
 * two can never disagree (the classic cause of "jumping" status lines).
 */
import type { RatePhase } from "./rate.ts"

const FULL = "▰"
const EMPTY = "▱"

/** Compact number: 950 → "950", 12_400 → "12.4K", 2_100_000 → "2.1M". */
export function compact(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0"
  if (value < 1000) return String(Math.round(value))
  if (value < 1_000_000) return `${(value / 1000).toFixed(value < 10_000 ? 1 : 0)}K`
  return `${(value / 1_000_000).toFixed(1)}M`
}

/** Left-pad to a fixed width so digits changing magnitude do not shift the line. */
export function field(value: string | number, width: number): string {
  return String(value).padStart(width)
}

const MARKS: Record<RatePhase, string> = { live: "~", settled: "✓", idle: " " }

/**
 * The speed phase mark on its own: "~" an estimate being measured now, "✓" the
 * average a finished turn settled on, a blank when nothing is generating. Zero
 * never wears a mark — there is no measurement to announce.
 */
export function rateMark(value: number, phase: RatePhase): string {
  return Number.isFinite(value) && Math.round(value) > 0 ? MARKS[phase] : " "
}

/**
 * Speed label with a fixed-shape slot: the mark says which number this is —
 * "~" an estimate being measured right now, "✓" the average a finished turn
 * settled on, a blank when nothing is being generated. Never empty: the
 * segment always renders, so the line shape stays constant.
 */
export function fmtRate(value: number, phase: RatePhase, digits = 3): string {
  const rounded = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
  return `${rateMark(rounded, phase)}${field(rounded, digits)} t/s`
}

/**
 * Reasoning depths spelled the way the host menu spells them. A variant id is
 * the only place OpenCode exposes effort (a `Variant` has no display title),
 * so the known ids read as words and everything else keeps its own name.
 */
const EFFORTS: ReadonlyMap<string, string> = new Map([
  ["none", "None"],
  ["minimal", "Minimal"],
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["xhigh", "Extra high"],
  ["max", "Max"],
])

/** Normalized variant key, or undefined when the variant carries no name at all. */
function variantKey(variant: string | undefined): string | undefined {
  const key = variant?.trim().toLowerCase()
  return key && key !== "default" ? key : undefined
}

/** Human label for a reasoning-depth variant id; undefined for anything else. */
export function effortLabel(variant: string | undefined): string | undefined {
  const key = variantKey(variant)
  return key ? EFFORTS.get(key) : undefined
}

/**
 * Model segment label: `short/Variant`, where a reasoning depth prints as a
 * word ("GPT-5/Extra high") and any other variant keeps its id ("GPT-5/codex").
 * The host reports "default" on every step, so it — like a missing variant —
 * adds nothing.
 */
export function fmtModel(short: string, variant: string | undefined): string {
  const key = variantKey(variant)
  if (!key) return short
  return `${short}/${EFFORTS.get(key) ?? variant!.trim()}`
}

/** Cost label: always money-shaped, "$0.00" for unknown/zero. */
export function money(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "$0.00"
  if (value < 0.01) return `$${value.toFixed(3)}`
  return `$${value.toFixed(2)}`
}

/** Elapsed time, shrinking precision as it grows: "45s" → "3m 07s" → "2h 05m" → "1d 2h". */
export function duration(ms: number): string {
  if (!Number.isFinite(ms)) return "0s"
  const total = Math.max(0, Math.floor(ms / 1000))
  const d = Math.floor(total / 86_400)
  const h = Math.floor((total % 86_400) / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`
  if (m > 0) return `${m}m ${String(s).padStart(2, "0")}s`
  return `${s}s`
}

/** Block meter of fixed width, e.g. meter(62, 8) → "▰▰▰▰▰▱▱▱". */
export function meter(pct: number, width: number): string {
  if (!Number.isSafeInteger(width) || width <= 0) return ""
  if (!Number.isFinite(pct)) return EMPTY.repeat(width)
  const filled = Math.max(0, Math.min(width, Math.round((pct / 100) * width)))
  return FULL.repeat(filled) + EMPTY.repeat(width - filled)
}
