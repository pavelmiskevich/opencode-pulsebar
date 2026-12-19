import assert from "node:assert/strict"
import { test } from "node:test"
import { ZERO_TOKENS, type Tokens } from "../src/lib/tokens.ts"
import {
  LEDGER_INITIAL,
  RETENTION_DAYS,
  ZERO_DAY,
  dayKey,
  lastRequest,
  periodTotals,
  recordTurns,
  usageLines,
  type Ledger,
  type RequestUsage,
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

// ————— Task 2: запрос и текст диалога —————

const msg = (type: "user" | "assistant", tokens?: Tokens, cost?: number) => ({ type, tokens, cost })
const noTokens: RequestUsage = { tokens: { ...ZERO_TOKENS, cache: { ...ZERO_TOKENS.cache } }, cost: 0 }

test("lastRequest sums the turn after the last user message", () => {
  const request = lastRequest([
    msg("user"),
    msg("assistant", tok(10, 5), 0.1),
    msg("user"),
    msg("assistant", tok(100, 20, 5, 1000, 10), 0.4),
    msg("assistant", tok(1, 1), 0),
  ])
  assert.deepEqual(request?.tokens, { input: 101, output: 21, reasoning: 5, cache: { read: 1000, write: 10 } })
  assert.equal(request?.cost, 0.4)
})

test("lastRequest without any user message sums all assistant steps", () => {
  const both = lastRequest([msg("assistant", tok(1, 0)), msg("assistant", tok(0, 2))])
  assert.deepEqual(both?.tokens, { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } })
  assert.equal(lastRequest([]), undefined)
  assert.equal(lastRequest([msg("user")]), undefined)
})

test("lastRequest treats a missing cost as zero", () => {
  const request = lastRequest([msg("assistant", tok(1, 1))])
  assert.equal(request?.cost, 0)
})

test("usageLines renders aligned rows", () => {
  const now = day("2026-12-17")
  const ledger = recordTurns(LEDGER_INITIAL, "a", [turn("m1", now, tok(1000, 200, 0, 0, 0), 3.41)], now)
  const request: RequestUsage = { tokens: tok(101, 21, 5, 1000, 10), cost: 0.4 }
  const session: RequestUsage = { tokens: tok(61000, 12000, 3000, 500000, 41000), cost: 1.83 }
  const rows = usageLines(ledger, now, request, session)
  assert.match(rows[0]!, /^request\s+in 101\s+out 21\s+reas 5\s+cache 1\.0K\s+\$0\.40$/)
  assert.match(rows[1]!, /^session\s+in 61K.*\$\d/)
  assert.match(rows[2]!, /^today\s+1\.2K tok\s+\$3\.41$/)
  assert.match(rows[3]!, /^week\s+1\.2K tok\s+\$3\.41$/)
  assert.match(rows[4]!, /^month\s+1\.2K tok\s+\$3\.41$/)
})

test("usageLines renders an em-dash request row when there is no request yet", () => {
  const rows = usageLines(undefined, day("2026-12-17"), undefined, noTokens)
  assert.match(rows[0]!, /^request\s+—$/)
})

test("empty ledger renders zero-shaped rows", () => {
  const rows = usageLines(undefined, day("2026-12-17"), undefined, noTokens)
  assert.equal(rows.length, 5)
  assert.match(rows[1]!, /^session\s+in 0\s+out 0\s+reas 0\s+cache 0\s+\$0\.00$/)
  assert.match(rows[2]!, /^today\s+0 tok\s+\$0\.00$/)
  assert.match(rows[3]!, /^week\s+0 tok\s+\$0\.00$/)
  assert.match(rows[4]!, /^month\s+0 tok\s+\$0\.00$/)
})

test("sparkline covers the last ten non-empty days", () => {
  const now = day("2026-12-17")
  let ledger = LEDGER_INITIAL
  for (let i = 0; i < 12; i++) {
    ledger = recordTurns(ledger, "a", [turn(`m${i}`, now - i * DAY_MS, tok(100, 0, 0, 0, 0), 0.1)], now)
  }
  const rows = usageLines(ledger, now, undefined, noTokens)
  assert.equal(rows.length, 6)
  const blocks = rows[5]!.match(/[▁▂▃▄▅▆▇█]+/)
  assert.ok(blocks, "sparkline row present")
  assert.equal(blocks![0].length, 10)
})
