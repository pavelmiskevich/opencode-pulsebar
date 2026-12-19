/**
 * Token usage ledger: one bucket per local day plus a per-session watermark
 * of the last recorded message id. Pure functions — the ledger is passed in
 * and a new one is returned, so the caller owns the state (and the storage
 * that persists it) and the tests stay deterministic.
 */
import type { Tokens } from "./tokens.ts"

/** Everything one local day cost: token parts and money. */
export type DayUsage = {
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  cost: number
}

/** The shared zero bucket — frozen, copy it before writing into it. */
export const ZERO_DAY: DayUsage = Object.freeze({
  input: 0,
  output: 0,
  reasoning: 0,
  cacheRead: 0,
  cacheWrite: 0,
  cost: 0,
})

/**
 * One finished assistant step as the plugin sees it. `id` is the message id
 * the watermark advances by; `time` is the local completion stamp — a step
 * without one is bucketed under `stamp`.
 */
export type TurnEntry = { id: string; time?: number; tokens: Tokens; cost: number }

export type Ledger = {
  version: 1
  /** Day buckets keyed by local "YYYY-MM-DD". */
  days: Record<string, DayUsage>
  /** Last recorded message id per session. */
  seen: Record<string, string>
}

export const LEDGER_INITIAL: Ledger = { version: 1, days: {}, seen: {} }

/** Day buckets older than this many local days are dropped on every record. */
export const RETENTION_DAYS = 92

const DAY_MS = 86_400_000

/** Local calendar date of a timestamp as "YYYY-MM-DD" (keys sort as strings). */
export function dayKey(stamp: number): string {
  const d = new Date(stamp)
  const month = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${d.getFullYear()}-${month}-${day}`
}

/** Entries the session has not contributed yet (plan semantics): after the
 * watermark entry when the list still contains it, id order when it does not. */
function unrecorded(entries: readonly TurnEntry[], watermark: string | undefined): readonly TurnEntry[] {
  if (watermark === undefined) return entries
  const at = entries.findLastIndex((entry) => entry.id === watermark)
  if (at >= 0) return entries.slice(at + 1)
  return entries.filter((entry) => entry.id > watermark)
}

/**
 * Record the steps a session added since its watermark and return a new
 * ledger; the input is never touched. Each entry lands in the day of its own
 * completion, and buckets past the retention horizon disappear — so entries
 * dated older than the cutoff never accumulate.
 */
export function recordTurns(
  ledger: Ledger,
  sessionID: string,
  entries: readonly TurnEntry[],
  stamp: number,
): Ledger {
  const watermark = ledger.seen[sessionID]
  const fresh = unrecorded(entries, watermark)
  if (fresh.length === 0) return ledger
  const days: Record<string, DayUsage> = {}
  for (const [key, bucket] of Object.entries(ledger.days)) days[key] = { ...bucket }
  let lastID = watermark
  for (const entry of fresh) {
    const key = dayKey(entry.time ?? stamp)
    const bucket: DayUsage = { ...(days[key] ?? ZERO_DAY) }
    bucket.input += entry.tokens.input
    bucket.output += entry.tokens.output
    bucket.reasoning += entry.tokens.reasoning
    bucket.cacheRead += entry.tokens.cache.read
    bucket.cacheWrite += entry.tokens.cache.write
    bucket.cost += entry.cost
    days[key] = bucket
    lastID = entry.id
  }
  const cutoff = dayKey(stamp - (RETENTION_DAYS - 1) * DAY_MS)
  for (const key of Object.keys(days)) {
    if (key < cutoff) delete days[key]
  }
  return { version: 1, days, seen: { ...ledger.seen, [sessionID]: lastID } }
}

/** Sum of the buckets of the last `days` local days ending at `now`. */
export function periodTotals(ledger: Ledger, days: number, now: number): DayUsage {
  const total: DayUsage = { ...ZERO_DAY }
  for (let i = 0; i < days; i++) {
    const bucket = ledger.days[dayKey(now - i * DAY_MS)]
    if (!bucket) continue
    total.input += bucket.input
    total.output += bucket.output
    total.reasoning += bucket.reasoning
    total.cacheRead += bucket.cacheRead
    total.cacheWrite += bucket.cacheWrite
    total.cost += bucket.cost
  }
  return total
}
