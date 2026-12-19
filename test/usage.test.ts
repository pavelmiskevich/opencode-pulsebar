import assert from "node:assert/strict"
import { test } from "node:test"
import { type Tokens } from "../src/lib/tokens.ts"
import {
  LEDGER_INITIAL,
  RETENTION_DAYS,
  ZERO_DAY,
  dayKey,
  periodTotals,
  recordTurns,
  type Ledger,
  type TurnEntry,
} from "../src/lib/usage.ts"

const tok = (input = 0, output = 0, reasoning = 0, read = 0, write = 0): Tokens =>
  ({ input, output, reasoning, cache: { read, write } })
const day = (iso: string, hour = 12) => new Date(`${iso}T${String(hour).padStart(2, "0")}:00:00`).getTime()
const DAY_MS = 86_400_000
const turn = (id: string, time: number, tokens: Tokens, cost = 0): TurnEntry => ({ id, time, tokens, cost })

test("dayKey renders the local date", () => {
  assert.equal(dayKey(day("2026-12-17")), "2026-12-17")
  assert.equal(dayKey(new Date(2026, 0, 5, 0, 30).getTime()), "2026-01-05")
})

test("entries land in the day of their own completion", () => {
  const stamp = day("2026-12-17")
  const ledger = recordTurns(LEDGER_INITIAL, "ses_a", [
    turn("m1", day("2026-12-16"), tok(100, 20, 3, 50, 4), 0.2),
    turn("m2", day("2026-12-17"), tok(7, 5, 1, 2, 1), 0.1),
  ], stamp)
  assert.equal(ledger.days["2026-12-16"]?.output, 20)
  assert.equal(ledger.days["2026-12-16"]?.input, 100)
  assert.equal(ledger.days["2026-12-16"]?.reasoning, 3)
  assert.equal(ledger.days["2026-12-16"]?.cacheRead, 50)
  assert.equal(ledger.days["2026-12-16"]?.cacheWrite, 4)
  assert.equal(ledger.days["2026-12-16"]?.cost, 0.2)
  assert.equal(ledger.days["2026-12-17"]?.output, 5)
  assert.equal(ledger.days["2026-12-17"]?.cost, 0.1)
  assert.equal(ledger.seen.ses_a, "m2")
})

test("watermark ignores ids already recorded", () => {
  const stamp = day("2026-12-17")
  const entries = [turn("m1", stamp, tok(10, 1, 0, 0, 0), 0.1), turn("m2", stamp, tok(1, 1, 0, 0, 0), 0.1)]
  const first = recordTurns(LEDGER_INITIAL, "a", entries, stamp)
  const second = recordTurns(first, "a", entries, stamp)
  assert.deepEqual(second, first)
  // Второй TUI: свой ledger с теми же ходами, но watermark от первого — без двойного счёта.
  const other = recordTurns(LEDGER_INITIAL, "a", entries, stamp)
  const merged = recordTurns({ ...other, seen: { ...first.seen } }, "a", entries, stamp)
  assert.deepEqual(merged.days, first.days)
  assert.equal(merged.seen.a, "m2")
})

test("watermark not in the list falls back to id order", () => {
  const stamp = day("2026-12-17")
  const base: Ledger = { version: 1, days: {}, seen: { a: "m2" } }
  const full = recordTurns(base, "a", [
    turn("m2", stamp, tok(100, 0, 0, 0, 0)),
    turn("m3", stamp, tok(10, 0, 0, 0, 0)),
    turn("m4", stamp, tok(1, 0, 0, 0, 0)),
  ], stamp)
  assert.equal(full.days["2026-12-17"]?.input, 11)
  assert.equal(full.seen.a, "m4")
  const pruned = recordTurns(base, "a", [
    turn("m1", stamp, tok(1000, 0, 0, 0, 0)),
    turn("m3", stamp, tok(10, 0, 0, 0, 0)),
  ], stamp)
  assert.equal(pruned.days["2026-12-17"]?.input, 10)
  assert.equal(pruned.seen.a, "m3")
})

test("retention drops buckets older than 92 local days", () => {
  const stamp = day("2026-12-17")
  assert.equal(RETENTION_DAYS, 92)
  const stale = recordTurns(LEDGER_INITIAL, "a", [turn("old", stamp - 92 * DAY_MS, tok(1, 0, 0, 0, 0))], stamp)
  assert.equal(stale.days[dayKey(stamp - 92 * DAY_MS)], undefined)
  const kept = recordTurns(LEDGER_INITIAL, "a", [turn("old", stamp - 91 * DAY_MS, tok(1, 0, 0, 0, 0))], stamp)
  assert.equal(kept.days[dayKey(stamp - 91 * DAY_MS)]?.input, 1)
})

test("periodTotals sums the last N local days", () => {
  const now = day("2026-12-17")
  let ledger = recordTurns(LEDGER_INITIAL, "a", [turn("m1", now, tok(0, 10, 0, 0, 0), 1)], now)
  ledger = recordTurns(ledger, "a", [turn("m2", day("2026-12-16"), tok(0, 20, 0, 0, 0), 2)], now)
  ledger = recordTurns(ledger, "a", [turn("m3", day("2026-12-09"), tok(0, 30, 0, 0, 0), 3)], now)
  assert.equal(periodTotals(ledger, 1, now).output, 10)
  assert.equal(periodTotals(ledger, 7, now).output, 30)
  assert.equal(periodTotals(ledger, 30, now).output, 60)
  assert.equal(periodTotals(ledger, 30, now).cost, 6)
  const empty = periodTotals(LEDGER_INITIAL, 7, now)
  assert.deepEqual(empty, ZERO_DAY)
})

test("recordTurns keeps the input ledger untouched", () => {
  function deepFreeze<T>(value: T): T {
    Object.freeze(value)
    for (const nested of Object.values(value as Record<string, unknown>)) {
      if (nested && typeof nested === "object") deepFreeze(nested)
    }
    return value
  }
  const stamp = day("2026-12-17")
  const input = deepFreeze({
    version: 1 as const,
    days: { "2026-12-16": { ...ZERO_DAY, input: 5 } },
    seen: { a: "m1" },
  })
  const entries = deepFreeze([turn("m1", stamp, tok(1, 0, 0, 0, 0)), turn("m2", stamp, tok(10, 0, 0, 0, 0))])
  const before = JSON.stringify(input)
  const next = recordTurns(input, "a", entries, stamp)
  assert.equal(JSON.stringify(input), before)
  assert.notEqual(next, input)
  assert.equal(next.days["2026-12-17"]?.input, 10)
  assert.equal(next.days["2026-12-16"]?.input, 5)
  assert.notEqual(next.days["2026-12-16"], input.days["2026-12-16"])
})

test("ZERO_DAY is frozen and never mutated", () => {
  assert.ok(Object.isFrozen(ZERO_DAY))
  assert.deepEqual(ZERO_DAY, { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0 })
  recordTurns(LEDGER_INITIAL, "a", [turn("m1", day("2026-12-17"), tok(3, 0, 0, 0, 0), 0)], day("2026-12-17"))
  assert.equal(ZERO_DAY.input, 0)
})

test("LEDGER_INITIAL is the documented empty ledger", () => {
  assert.deepEqual(LEDGER_INITIAL, { version: 1, days: {}, seen: {} })
})
