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
  type SeenMark,
  type TurnEntry,
} from "../src/lib/usage.ts"

const tok = (input = 0, output = 0, reasoning = 0, read = 0, write = 0): Tokens =>
  ({ input, output, reasoning, cache: { read, write } })
const day = (iso: string, hour = 12) => new Date(`${iso}T${String(hour).padStart(2, "0")}:00:00`).getTime()
const DAY_MS = 86_400_000
const turn = (id: string, time: number, tokens: Tokens, cost = 0): TurnEntry => ({ id, time, tokens, cost })
const mark = (id: string, at: number): SeenMark => ({ id, at })

/** Run the assertions in another zone; TZ changes are process-wide. */
function inZone(zone: string, body: () => void): void {
  const previous = process.env.TZ
  process.env.TZ = zone
  try {
    body()
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
}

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
  assert.equal(ledger.seen.ses_a?.id, "m2")
})

test("watermark ignores ids already recorded", () => {
  const stamp = day("2026-12-17")
  const entries = [turn("m1", stamp, tok(10, 1, 0, 0, 0), 0.1), turn("m2", stamp, tok(1, 1, 0, 0, 0), 0.1)]
  const first = recordTurns(LEDGER_INITIAL, "a", entries, stamp)
  const second = recordTurns(first, "a", entries, stamp)
  assert.equal(second, first)
  // A second TUI with the first one's watermark must not count anything twice.
  const other = recordTurns(LEDGER_INITIAL, "a", entries, stamp)
  const merged = recordTurns({ ...other, seen: { ...first.seen } }, "a", entries, stamp)
  assert.deepEqual(merged.days, first.days)
  assert.equal(merged.seen.a?.id, "m2")
})

test("watermark not in the list falls back to id order", () => {
  const stamp = day("2026-12-17")
  const base: Ledger = { version: 1, days: {}, seen: { a: mark("m2", stamp) } }
  const full = recordTurns(base, "a", [
    turn("m2", stamp, tok(100, 0, 0, 0, 0)),
    turn("m3", stamp, tok(10, 0, 0, 0, 0)),
    turn("m4", stamp, tok(1, 0, 0, 0, 0)),
  ], stamp)
  assert.equal(full.days["2026-12-17"]?.input, 11)
  assert.equal(full.seen.a?.id, "m4")
  const pruned = recordTurns(base, "a", [
    turn("m1", stamp, tok(1000, 0, 0, 0, 0)),
    turn("m3", stamp, tok(10, 0, 0, 0, 0)),
  ], stamp)
  assert.equal(pruned.days["2026-12-17"]?.input, 10)
  assert.equal(pruned.seen.a?.id, "m3")
})

test("retention drops buckets older than 92 local days", () => {
  const stamp = day("2026-12-17")
  assert.equal(RETENTION_DAYS, 92)
  const stale = recordTurns(LEDGER_INITIAL, "a", [turn("old", stamp - 92 * DAY_MS, tok(1, 0, 0, 0, 0))], stamp)
  assert.equal(stale.days[dayKey(stamp - 92 * DAY_MS)], undefined)
  const kept = recordTurns(LEDGER_INITIAL, "a", [turn("old", stamp - 91 * DAY_MS, tok(1, 0, 0, 0, 0))], stamp)
  assert.equal(kept.days[dayKey(stamp - 91 * DAY_MS)]?.input, 1)
})

test("retention counts local days, not elapsed 24-hour windows", () => {
  // Berlin, 2026-03-29: the spring-forward night has 23 hours. The horizon
  // under the midnight edge must be the calendar day, not the shifted clock.
  inZone("Europe/Berlin", () => {
    const stamp = new Date(2026, 2, 30, 0, 30).getTime()
    const inside = recordTurns(
      LEDGER_INITIAL,
      "a",
      [turn("old", new Date(2025, 11, 29, 12).getTime(), tok(1, 0, 0, 0, 0), 0)],
      stamp,
    )
    assert.equal(inside.days["2025-12-29"]?.input, 1)
    const outside = recordTurns(
      LEDGER_INITIAL,
      "a",
      [turn("old", new Date(2025, 11, 28, 12).getTime(), tok(1, 0, 0, 0, 0), 0)],
      stamp,
    )
    assert.equal(outside.days["2025-12-28"], undefined)
  })
})

test("periodTotals walks local calendar days across a DST shift", () => {
  // 2026-03-29 Berlin is the 23-hour day: subtracting 86_400_000 ms lands on
  // the day before and counts 2026-03-28 twice instead of 2026-03-29 once.
  inZone("Europe/Berlin", () => {
    const now = new Date(2026, 2, 30, 0, 30).getTime()
    const ledger: Ledger = {
      version: 1,
      days: {
        "2026-03-28": { ...ZERO_DAY, output: 100 },
        "2026-03-29": { ...ZERO_DAY, output: 1 },
      },
      seen: {},
    }
    assert.equal(periodTotals(ledger, 2, now).output, 1)
    assert.equal(periodTotals(ledger, 3, now).output, 101)
  })
})

test("watermarks roll off with the same retention as the buckets", () => {
  const stamp = day("2026-12-17")
  let ledger = recordTurns(LEDGER_INITIAL, "old", [turn("m1", day("2026-09-01"), tok(5, 0, 0, 0, 0), 0)], day("2026-09-01"))
  ledger = recordTurns(ledger, "fresh", [turn("m1", day("2026-12-16"), tok(2, 0, 0, 0, 0), 0)], day("2026-12-16"))
  const next = recordTurns(ledger, "a", [turn("x", stamp, tok(1, 0, 0, 0, 0), 0)], stamp)
  assert.equal(next.seen.old, undefined) // its last fold predates the horizon
  assert.ok(next.seen.fresh) // an active session's watermark stays
  assert.equal(next.seen.a?.id, "x")
  // Replaying an expired session cannot resurrect old buckets: they are pruned again.
  const replay = recordTurns(next, "old", [turn("m1", day("2026-09-01"), tok(7, 0, 0, 0, 0), 1)], stamp)
  assert.equal(replay.days[dayKey(day("2026-09-01"))], undefined)
  assert.equal(next.days["2026-12-17"]?.input, 1)
})

test("a corrupt draft cannot crash the fold", () => {
  const stamp = day("2026-12-17")
  const corrupt = {
    version: 1,
    days: { "2026-12-17": { input: "12", output: Number.NaN, cost: null }, garbage: 42 },
    seen: { a: "m1", b: null },
  } as unknown as Ledger
  const next = recordTurns(corrupt, "a", [turn("m2", stamp, tok(1, 1, 0, 0, 0), 0.1)], stamp)
  assert.equal(next.days["2026-12-17"]?.input, 1) // "12" reads as zero
  assert.equal(next.days["2026-12-17"]?.output, 1) // NaN reads as zero
  assert.equal(next.days["2026-12-17"]?.cost, 0.1)
  assert.equal((next.days as Record<string, unknown>).garbage, undefined) // non-buckets are dropped
  assert.equal(next.seen.b, undefined)
  assert.equal(next.seen.a?.id, "m2") // a string watermark falls back to no watermark
})

test("non-finite entry values are recorded as zero", () => {
  const stamp = day("2026-12-17")
  const dirty = recordTurns(LEDGER_INITIAL, "a", [
    { id: "m1", time: Number.NaN, tokens: tok(Number.NaN, 5, 0, 0, 0), cost: Number.POSITIVE_INFINITY },
  ], stamp)
  assert.equal(dirty.days["2026-12-17"]?.input, 0)
  assert.equal(dirty.days["2026-12-17"]?.output, 5)
  assert.equal(dirty.days["2026-12-17"]?.cost, 0)
})

test("periodTotals ignores corrupt buckets", () => {
  const now = day("2026-12-17")
  const corrupt = {
    version: 1,
    days: { "2026-12-17": { input: Number.NaN, output: "7" }, "2026-12-16": 5 },
    seen: {},
  } as unknown as Ledger
  const total = periodTotals(corrupt, 2, now)
  assert.deepEqual(total, { ...ZERO_DAY })
})

test("lastRequest ignores corrupt values", () => {
  const request = lastRequest([
    { type: "assistant", tokens: tok(1, Number.NaN), cost: Number.NaN },
  ])
  assert.equal(request?.tokens.input, 1)
  assert.equal(request?.tokens.output, 0)
  assert.equal(request?.cost, 0)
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
    seen: { a: mark("m1", stamp) },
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
  for (const value of [LEDGER_INITIAL, LEDGER_INITIAL.days, LEDGER_INITIAL.seen]) assert.ok(Object.isFrozen(value))
})

test("a 09:00 watermark survives the entire oldest retained calendar day", () => {
  const first = day("2026-01-01", 9)
  const stamp = day("2026-04-02", 18)
  const entries = [turn("one", first, tok(7, 1))]
  const base = recordTurns(LEDGER_INITIAL, "a", entries, first)
  const next = recordTurns(base, "b", [turn("m1", stamp, tok(5))], stamp)
  assert.deepEqual(next.seen.a, base.seen.a)
  assert.equal(recordTurns(next, "a", entries, stamp).days["2026-01-01"].input, 7)
  const tomorrow = day("2026-04-03", 1)
  const expired = recordTurns(next, "b", [turn("m2", tomorrow, tok(1))], tomorrow)
  assert.equal(expired.days["2026-01-01"], undefined)
  assert.equal(expired.seen.a, undefined)
})

test("counts are non-negative integers and prices keep their fractions", () => {
  const stamp = day("2026-12-17")
  const dirty = { ...ZERO_DAY, input: -20, output: 4.9, cacheRead: -1, cacheWrite: 5.5, cost: -2 }
  const base: Ledger = { version: 1, days: { [dayKey(stamp)]: dirty }, seen: {} }
  assert.deepEqual(periodTotals(base, 1, stamp), { ...ZERO_DAY, output: 4, cacheWrite: 5 })
  const tokens = tok(9.9, -7, 2.3, -10, 1.1)
  const next = recordTurns(base, "a", [turn("one", stamp, tokens, 0.35)], stamp)
  assert.deepEqual(next.days[dayKey(stamp)], { ...ZERO_DAY, input: 9, output: 4, reasoning: 2, cacheWrite: 6, cost: 0.35 })
  assert.deepEqual(lastRequest([{ type: "assistant", tokens, cost: -9 }]), { tokens: tok(9, 0, 2, 0, 1), cost: 0 })
})

test("invalid recording clocks cannot create a bogus day or watermark", () => {
  for (const stamp of [NaN, Infinity, -Infinity, -1, 0, Number.MAX_VALUE]) {
    assert.equal(recordTurns(LEDGER_INITIAL, "a", [turn("one", stamp, tok(5))], stamp), LEDGER_INITIAL)
  }
})

test("a synthetic or compaction request starts a new group of assistant steps", () => {
  for (const type of ["synthetic", "compaction"]) {
    const result = lastRequest([
      { type: "user" }, { type: "assistant", tokens: tok(100) }, { type },
      { type: "assistant", tokens: tok(5) }, { type: "assistant", tokens: tok(7) },
    ])
    assert.equal(result?.tokens.input, 12)
  }
})

// ————— The request row and the dialog text —————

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

test("detail columns keep a space for the widest compact values", () => {
  const now = day("2026-12-17")
  const huge: RequestUsage = {
    tokens: tok(100_000_000, 100_000_000, 100_000_000, 50_000_000, 50_000_000),
    cost: 12.5,
  }
  const rows = usageLines(undefined, now, huge, huge)
  // "100.0M" fills the compact budget; the column must still separate itself.
  assert.match(rows[0]!, /^request\s+in 100\.0M out 100\.0M reas 100\.0M cache 100\.0M \$12\.50$/)
})

test("period rows line their money up in one column", () => {
  const now = day("2026-12-17")
  let ledger = recordTurns(LEDGER_INITIAL, "a", [turn("m1", now, tok(0, 10, 0, 0, 0), 0.5)], now)
  ledger = recordTurns(ledger, "a", [turn("m2", day("2026-12-12"), tok(0, 900_000, 0, 0, 0), 4.25)], now)
  const rows = usageLines(ledger, now, undefined, noTokens)
  const money = rows.slice(2, 5).map((row) => row.lastIndexOf("$"))
  assert.equal(money[1], money[0])
  assert.equal(money[2], money[0])
  assert.match(rows[2]!, /^today\s+10 tok\s+\$0\.50$/)
  assert.match(rows[3]!, /^week\s+900K tok\s+\$4\.75$/)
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
