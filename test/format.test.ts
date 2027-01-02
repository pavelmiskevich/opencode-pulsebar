import assert from "node:assert/strict"
import { test } from "node:test"
import { compact, displayWidth, duration, effortLabel, field, fmtModel, fmtRate, meter, money } from "../src/lib/format.ts"

test("compact: plain numbers below 1000", () => {
  assert.equal(compact(0), "0")
  assert.equal(compact(-5), "0")
  assert.equal(compact(Number.NaN), "0")
  assert.equal(compact(999.4), "999")
})

test("compact: thousands keep one decimal under 10k, none above", () => {
  assert.equal(compact(1000), "1.0K")
  assert.equal(compact(4_200), "4.2K")
  assert.match(compact(9_950), /^(9\.9K|10\.0K)$/) // float rounding at the boundary
  assert.equal(compact(10_000), "10K")
  assert.equal(compact(12_400), "12K")
  assert.equal(compact(999_999), "1000K")
})

test("compact: millions", () => {
  assert.equal(compact(1_000_000), "1.0M")
  assert.equal(compact(2_100_000), "2.1M")
})

test("field: pads to fixed width, never truncates", () => {
  assert.equal(field(5, 3), "  5")
  assert.equal(field(100, 3), "100")
  assert.equal(field(1234, 3), "1234")
  assert.equal(field("87%", 4), " 87%")
})

test("fmtRate: a live value carries the tilde, a settled one the check", () => {
  assert.equal(fmtRate(62.4, "live"), "~ 62 t/s")
  assert.equal(fmtRate(62.4, "settled"), "✓ 62 t/s")
})

test("fmtRate: idle and zero values keep a blank mark", () => {
  assert.equal(fmtRate(0, "idle"), "   0 t/s")
  assert.equal(fmtRate(0, "live"), "   0 t/s")
  assert.equal(fmtRate(0, "settled"), "   0 t/s")
})

test("fmtRate: one digit is not truncated and four digits are not clipped", () => {
  assert.equal(fmtRate(7, "live"), "~  7 t/s")
  assert.equal(fmtRate(1234, "live"), "~1234 t/s")
})

test("fmtRate: every phase and magnitude keeps the same shape", () => {
  const widths = new Set(
    [
      fmtRate(0, "idle"),
      fmtRate(0, "live"),
      fmtRate(7, "live"),
      fmtRate(7, "settled"),
      fmtRate(99, "settled"),
      fmtRate(100, "live"),
      fmtRate(100, "settled"),
    ].map((text) => text.length),
  )
  assert.equal(widths.size, 1)
})

test("money: always dollar-shaped", () => {
  assert.equal(money(0), "$0.00")
  assert.equal(money(-1), "$0.00")
  assert.equal(money(0.004), "$0.004")
  assert.equal(money(1.2), "$1.20")
  assert.equal(money(1234.5), "$1234.50")
})

test("duration: precision shrinks as the session grows", () => {
  assert.equal(duration(0), "0s")
  assert.equal(duration(45_000), "45s")
  assert.equal(duration(59_000), "59s")
  assert.equal(duration(187_000), "3m 07s")
  assert.equal(duration(3_725_000), "1h 02m")
  assert.equal(duration(90_060_000), "1d 1h")
  assert.equal(duration(-1), "0s")
})

test("duration: padded minutes and seconds keep the width stable", () => {
  assert.equal(duration(60_000).length, duration(599_000).length)
})

test("non-finite measurements retain the normal zero shapes", () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.equal(duration(value), "0s")
    assert.equal(fmtRate(value, "live"), "   0 t/s")
    assert.equal(fmtRate(value, "settled"), "   0 t/s")
    assert.equal(meter(value, 8), "▱".repeat(8))
  }
})

test("invalid meter widths render an empty field", () => {
  for (const width of [-1, 0, 1.5, NaN, Infinity, -Infinity]) assert.equal(meter(50, width), "")
})

test("meter: fixed width, rounded fill, clamped bounds", () => {
  assert.equal(meter(0, 8), "▱▱▱▱▱▱▱▱")
  assert.equal(meter(100, 8), "▰▰▰▰▰▰▰▰")
  assert.equal(meter(-10, 8), "▱▱▱▱▱▱▱▱")
  assert.equal(meter(110, 8), "▰▰▰▰▰▰▰▰")
  assert.equal(meter(62.5, 8), "▰▰▰▰▰▱▱▱")
  assert.equal(meter(70, 8), "▰▰▰▰▰▰▱▱")
  assert.equal(meter(50, 12).length, 12)
})

test("effortLabel: every reasoning depth reads like the host menu", () => {
  assert.equal(effortLabel("none"), "None")
  assert.equal(effortLabel("minimal"), "Minimal")
  assert.equal(effortLabel("low"), "Low")
  assert.equal(effortLabel("medium"), "Medium")
  assert.equal(effortLabel("high"), "High")
  assert.equal(effortLabel("xhigh"), "Extra high")
  assert.equal(effortLabel("max"), "Max")
})

test("effortLabel: forgiving about case and blanks, silent about the rest", () => {
  assert.equal(effortLabel("HIGH"), "High")
  assert.equal(effortLabel("  xhigh  "), "Extra high")
  assert.equal(effortLabel("default"), undefined) // the host reports it on every step
  assert.equal(effortLabel(""), undefined)
  assert.equal(effortLabel("   "), undefined)
  assert.equal(effortLabel(undefined), undefined)
  assert.equal(effortLabel("codex"), undefined) // style variants are not reasoning depths
})

test("fmtModel: reasoning depth replaces the raw variant id", () => {
  assert.equal(fmtModel("GPT-5", "xhigh"), "GPT-5/Extra high")
  assert.equal(fmtModel("Claude Sonnet 4.5", "high"), "Claude Sonnet 4.5/High")
})

test("fmtModel: non-effort variants stay as they were", () => {
  assert.equal(fmtModel("GPT-5", "codex"), "GPT-5/codex")
})

test("fmtModel: default, empty and missing variants add nothing", () => {
  assert.equal(fmtModel("GPT-5", "default"), "GPT-5")
  assert.equal(fmtModel("GPT-5", ""), "GPT-5")
  assert.equal(fmtModel("GPT-5", undefined), "GPT-5")
})

test("displayWidth: emoji and wide glyphs cost the cells the host renderer gives them", () => {
  assert.equal(displayWidth(""), 0)
  assert.equal(displayWidth("Qwen3.8-Flash-Next (local)"), 26)
  assert.equal(displayWidth("⚡"), 2) // one code unit, two columns — the .length lie
  assert.equal(displayWidth("⏱"), 2)
  assert.equal(displayWidth("📁"), 2)
  assert.equal(displayWidth("⚡️"), 2) // a variation selector adds nothing
  assert.equal(displayWidth("⎇"), 1) // ambiguous width reads narrow, as the host does
  assert.equal(displayWidth("●"), 1)
  assert.equal(displayWidth("▰▰▰▰▰▱▱▱"), 8)
  assert.equal(displayWidth("−3"), 2)
  assert.equal(displayWidth("é"), 1)
  assert.equal(displayWidth("ф"), 1)
  assert.equal(displayWidth("漢字"), 4)
  assert.equal(displayWidth("项目"), 4) // the branch name from issue #15: 2 characters, 4 columns
  assert.equal(displayWidth("ｆｕｌｌ"), 8)
})

test("displayWidth: never narrower than the sequence it renders as", () => {
  assert.ok(displayWidth("👍🏽") >= 2) // skin-tone modifier: overcounting is safe, under is not
  assert.ok(displayWidth("👨‍👩‍👧") >= 2)
  assert.equal(displayWidth("x‍y"), 2) // the joiner itself claims no cell
})

// The reviewer's edge cases: narrowing \p{M} to Mn+Me keeps spacing combining
// marks (which take a cell), a keycap is one two-cell glyph, and two East Asian
// Wide ranges were missing from the table.
test("displayWidth: spacing combining marks ride along, not disappear", () => {
  assert.equal(displayWidth("\u0915\u093E"), 2) // Devanagari KA + AA vowel sign (Mc): two cells
  assert.equal(displayWidth("é"), 1) // a non-spacing mark (Mn) still costs nothing
})

test("displayWidth: a keycap sequence is one two-cell glyph", () => {
  assert.equal(displayWidth("1️⃣"), 2) // base + VS16 + combining enclosing keycap
  assert.equal(displayWidth("#️⃣"), 2)
  assert.equal(displayWidth("1"), 1) // without the keycap the digit stays one cell
})

test("displayWidth: East Asian Wide ranges the table was missing", () => {
  assert.equal(displayWidth("〈〉"), 4) // U+2329–U+232A angle brackets
  assert.equal(displayWidth("🈀"), 2) // U+1F200, start of the ideographic supplement block
  assert.equal(displayWidth("🉑"), 2) // U+1F251, its end
})

// The rest of the host's two-cell table (checked code point by code point
// against the `string-width` the host itself bundles): the bar must never
// plan fewer cells than the renderer will charge.
test("displayWidth: every wide block the host charges two cells for", () => {
  assert.equal(displayWidth("☰☷"), 4) // trigrams U+2630–U+2637
  assert.equal(displayWidth("⚊"), 2) // monogram U+268A
  assert.equal(displayWidth("䷀"), 2) // Yijing hexagram U+4DC0
  assert.equal(displayWidth("\u{1AFF0}"), 2) // Khitan vertical form U+1AFF0
  assert.equal(displayWidth("𛀀"), 2) // Kana extension U+1B000
  assert.equal(displayWidth("𝍠"), 2) // counting rod U+1D360
  assert.equal(displayWidth("🏻"), 2) // skin-tone modifier U+1F3FB
})

// Format characters the host does not hide claim a cell; the zero-width ones
// (word joiners, ZWJ/ZWNJ, BOM) stay free.
test("displayWidth: visible format characters pay, invisible ones ride", () => {
  assert.equal(displayWidth("؀x"), 2) // U+0600 Arabic sign: the host charges a cell
  assert.equal(displayWidth("x‍y"), 2) // ZWJ still costs nothing between letters
  assert.equal(displayWidth("x﻿y"), 2) // BOM still costs nothing
})

// A combining mark that opens the string has no base to attach to. For marks
// outside the host's free set (Hebrew points, Indic vowels) the host measures
// its own cluster charging a cell; for the free ones we over-pay one cell,
// which never wraps the bar.
test("displayWidth: a leading combining mark claims a cell", () => {
  assert.equal(displayWidth("ְx"), 2) // U+05B0 Hebrew point: the host charges it a cell
  assert.equal(displayWidth("́x"), 2) // U+0301 the host leaves free alone — one cell over is safe
})
