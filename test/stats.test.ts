import { strict as assert } from "node:assert"
import { test } from "node:test"

import { STATS_WINDOW, pushTurn, sparkline, speedStats, statsLines } from "../src/lib/stats.ts"

test("non-finite current speed has the same column width and mark as zero", () => {
  const zero = statsLines([25], { value: 0, phase: "idle" })
  for (const value of [NaN, Infinity, -Infinity]) {
    assert.deepEqual(statsLines([25], { value, phase: "live" }), zero)
  }
})

// ------------------------------------------------------------- the window

test("pushTurn: appends a turn and keeps the newest last", () => {
  assert.deepEqual(pushTurn([], 40), [40])
  assert.deepEqual(pushTurn([40], 60), [40, 60])
})

test("pushTurn: the window is capped and the oldest turn falls out", () => {
  const full = pushTurn([1, 2, 3], 4, 3)
  assert.deepEqual(full, [2, 3, 4])
  assert.equal(pushTurn(full, 5, 3).length, 3)
  assert.deepEqual(pushTurn(full, 5, 3), [3, 4, 5])
})

test("pushTurn: a value that cannot be a speed is not recorded", () => {
  assert.deepEqual(pushTurn([10], 0), [10])
  assert.deepEqual(pushTurn([10], -5), [10])
  assert.deepEqual(pushTurn([10], Number.NaN), [10])
  assert.deepEqual(pushTurn([10], Number.POSITIVE_INFINITY), [10])
})

test("pushTurn: a window is never mutated in place", () => {
  const before = [10, 20]
  pushTurn(before, 30)
  assert.deepEqual(before, [10, 20])
})

test("STATS_WINDOW is the documented default window", () => {
  assert.equal(STATS_WINDOW, 20)
  assert.equal(pushTurn(new Array(30).fill(10), 40).length, STATS_WINDOW)
})

// --------------------------------------------------------------- the stats

test("speedStats: an empty window has nothing to report", () => {
  assert.equal(speedStats([]), undefined)
})

test("speedStats: one turn is its own avg, p50 and p95", () => {
  assert.deepEqual(speedStats([42]), { count: 1, avg: 42, p50: 42, p95: 42, min: 42, max: 42 })
})

test("speedStats: duplicates are kept, not deduplicated", () => {
  const stats = speedStats([50, 50, 50, 50])
  assert.equal(stats?.count, 4)
  assert.equal(stats?.avg, 50)
  assert.equal(stats?.p50, 50)
})

test("speedStats: percentiles use the nearest rank, so an even window takes the lower middle", () => {
  // 1..10 sorted; p50 → rank ceil(0.5·10)=5 → 5th value, p95 → rank 10 → 10th
  const stats = speedStats([10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
  assert.equal(stats?.p50, 50)
  assert.equal(stats?.p95, 100)
  assert.equal(stats?.avg, 55)
})

test("speedStats: a spike moves p95 and max, not p50", () => {
  const calm = [10, 12, 11, 13, 12, 11, 10, 12, 11, 12]
  const spiked = speedStats([...calm, 400])
  assert.equal(speedStats(calm)?.p50, 11)
  assert.ok((spiked?.p50 ?? 0) <= 13, `one spike must not drag the median: ${spiked?.p50}`)
  assert.equal(spiked?.max, 400)
  assert.ok((spiked?.p95 ?? 0) > (speedStats(calm)?.p95 ?? 0))
})

test("speedStats: order of the window does not matter", () => {
  const a = speedStats([30, 10, 20])
  const b = speedStats([10, 20, 30])
  assert.deepEqual(a, b)
})

test("speedStats: min and max are the observed extremes", () => {
  const stats = speedStats([7, 99, 42])
  assert.equal(stats?.min, 7)
  assert.equal(stats?.max, 99)
})

// ------------------------------------------------------------- sparkline

test("sparkline: an empty window draws nothing", () => {
  assert.equal(sparkline([]), "")
})

test("sparkline: a constant window sits on one level", () => {
  assert.equal(sparkline([50, 50, 50]), "▄▄▄")
})

test("sparkline: the low end and the high end get the end blocks", () => {
  const line = sparkline([10, 60])
  assert.equal(line.length, 2)
  assert.equal(line[0], "▁")
  assert.equal(line[1], "█")
})

test("sparkline: one value has no variation to show", () => {
  assert.equal(sparkline([33]), "▄")
})

test("sparkline: values between the extremes are scaled", () => {
  const line = sparkline([0, 50, 100])
  assert.equal(line.length, 3)
  assert.equal(line[0], "▁")
  assert.equal(line[2], "█")
  assert.ok("▃▄▅".includes(line[1]), `middle of 0/50/100 should be mid-level, got ${line[1]}`)
})

// ----------------------------------------------------------------- dialog

test("statsLines: without turns the dialog says so instead of showing zeros", () => {
  assert.deepEqual(statsLines([], { value: 0, phase: "idle" }), ["No finished turns measured yet."])
})

test("statsLines: one line per figure plus the sparkline", () => {
  const lines = statsLines([10, 20, 30, 40], { value: 25, phase: "live" })
  assert.equal(lines.length, 6)
  assert.match(lines[0], /^now.*25 t\/s/)
  assert.match(lines[0], /~/, "the current value carries its phase mark")
  assert.match(lines[1], /^avg\s+25 t\/s/)
  assert.match(lines[2], /^p50\s+20 t\/s/)
  assert.match(lines[3], /^p95\s+40 t\/s/)
  assert.match(lines[4], /^turns\s+4 of 20$/)
  assert.equal(lines[5].length, 4)
})

test("statsLines: the settled current value is marked with the check", () => {
  const lines = statsLines([10, 20, 30], { value: 20, phase: "settled" })
  assert.match(lines[0], /✓/)
})

test("statsLines: figures line up in the same columns", () => {
  const lines = statsLines([5, 500, 50, 5000], { value: 7, phase: "idle" })
  const column = (line: string) => line.indexOf("t/s")
  const seen = new Set(lines.slice(0, 4).map(column))
  assert.equal(seen.size, 1, `t/s columns: ${[...seen].join(", ")}`)
})

test("statsLines: an idle current value wears no mark", () => {
  const lines = statsLines([10, 20], { value: 0, phase: "idle" })
  assert.ok(!/[~✓]/.test(lines[0]), `idle must not claim a phase: ${lines[0]}`)
})
