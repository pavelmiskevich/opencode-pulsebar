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
  return Math.max(0, Math.round(value)) > 0 ? MARKS[phase] : " "
}

/**
 * Speed label with a fixed-shape slot: the mark says which number this is —
 * "~" an estimate being measured right now, "✓" the average a finished turn
 * settled on, a blank when nothing is being generated. Never empty: the
 * segment always renders, so the line shape stays constant.
 */
export function fmtRate(value: number, phase: RatePhase): string {
  const rounded = Math.max(0, Math.round(value))
  return `${rateMark(value, phase)}${field(rounded, 3)} t/s`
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
  const filled = Math.max(0, Math.min(width, Math.round((pct / 100) * width)))
  return FULL.repeat(filled) + EMPTY.repeat(width - filled)
}

/** Segment prefixes: tui.tsx renders them and the planner pays for them. One
 *  constant each, so the two sides can never drift apart (#27). */
export const ICON_DIR = "📁"
export const ICON_BRANCH = "⎇"
export const ICON_RATE = "⚡"
export const ICON_TIME = "⏱"

/** Combining marks, format characters and selectors: they ride along. */
const INVISIBLE = /[\p{M}\p{Cf}\p{Cc}\u200B-\u200F\uFE00-\uFE0F\uFEFF]/u

/** Emoji take two cells in the host's text measurement — ⚡ and ⏱ included,
 *  even though they are single code units and default to text art. */
const EMOJI = /\p{Extended_Pictographic}/u

/** East Asian Wide/Fullwidth blocks and the private-use area (powerline
 *  glyphs may render wide); each entry is an inclusive code-point range. */
const WIDE: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x115f], // Hangul Jamo
  [0x2e80, 0x303e], // CJK radicals … punctuation
  [0x3041, 0x33ff], // kana … compatibility
  [0x3400, 0x4dbf], // CJK extension A
  [0x4e00, 0x9fff], // CJK unified
  [0xa000, 0xa4cf], // Yi
  [0xa960, 0xa97f], // Hangul Jamo extended A
  [0xac00, 0xd7a3], // Hangul syllables
  [0xf900, 0xfaff], // CJK compatibility ideographs
  [0xe000, 0xf8ff], // private use
  [0xfe10, 0xfe19], // vertical forms
  [0xfe30, 0xfe6f], // compatibility forms
  [0xff00, 0xff60], // fullwidth forms
  [0xffe0, 0xffe6], // fullwidth signs
  [0x17000, 0x18aff], // Tangut
  [0x1b170, 0x1b2ff], // Nushu
  [0x20000, 0x2fffd], // CJK extension B and beyond
  [0x30000, 0x3fffd],
]

/**
 * Columns a string occupies in the terminal, measured the way the host's
 * renderer measures it (`bun.stringWidth` / the `string-width` package):
 * `.length` lies — `⚡` is one code unit but two columns, which is how the
 * bar wrapped to a second line (#27). Counted per code point, so a complex
 * emoji sequence costs one cell pair per character it is made of: that can
 * over-estimate a glyph the renderer draws in two columns, never under-
 * estimate it — a line planned with this function never wraps.
 */
export function displayWidth(text: string): number {
  let width = 0
  for (const char of text) {
    if (INVISIBLE.test(char)) continue
    if (EMOJI.test(char)) {
      width += 2
      continue
    }
    const cp = char.codePointAt(0) ?? 0
    if (WIDE.some(([lo, hi]) => cp >= lo && cp <= hi)) {
      width += 2
      continue
    }
    width += 1
  }
  return width
}
