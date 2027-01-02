/**
 * Token usage ledger: one bucket per local day plus one per-session watermark
 * of the last step recorded. Pure functions — the ledger is passed in and a
 * new one is returned, so the caller owns the state (and the storage that
 * persists it) and the tests stay deterministic. Values arriving from a
 * persisted draft may be corrupt; every read sanitizes them.
 */
import { compact, field, money } from "./format.ts"
import { sparkline } from "./stats.ts"
import { positiveOrZero, type Tokens } from "./tokens.ts"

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

/** One session's watermark: last recorded step id and when it landed. */
export type SeenMark = { id: string; at: number }

export type Ledger = {
  version: 1
  /** Day buckets keyed by local "YYYY-MM-DD". */
  days: Record<string, DayUsage>
  /** Last recorded step per session; rolls off with the retention window. */
  seen: Record<string, SeenMark>
}

export const LEDGER_INITIAL: Ledger = Object.freeze({
  version: 1,
  days: Object.freeze({}),
  seen: Object.freeze({}),
})

/** Buckets and watermarks older than this many local days drop on every record. */
export const RETENTION_DAYS = 92

/** Local calendar date of a timestamp as "YYYY-MM-DD" (keys sort as strings). */
export function dayKey(stamp: number): string {
  const d = new Date(stamp)
  const month = String(d.getMonth() + 1).padStart(2, "0")
  const day = String(d.getDate()).padStart(2, "0")
  return `${d.getFullYear()}-${month}-${day}`
}

/**
 * The local date `days` before `stamp`, shifted by calendar rather than by a
 * fixed 86_400_000 ms: DST days are 23 or 25 hours long, and noon avoids the
 * midnight edges where the clock jumps.
 */
function shiftDays(stamp: number, days: number): number {
  const d = new Date(stamp)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days, 12).getTime()
}

function tokenCount(value: unknown): number {
  const count = Math.trunc(positiveOrZero(value))
  return Number.isSafeInteger(count) ? count : 0
}

function timestamp(value: unknown): number {
  const at = positiveOrZero(value)
  return Number.isFinite(new Date(at).getTime()) ? at : 0
}

/** Object view of a value the persisted draft may have lost its shape on. */
function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}
}

/** A plausible bucket key: what `dayKey` could have produced. */
function isDayKey(key: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false
  return dayKey(new Date(`${key}T12:00:00`).getTime()) === key
}

/** One day bucket read out of a possibly corrupt draft. */
function cleanDay(value: unknown): DayUsage {
  const day = record(value)
  return {
    input: tokenCount(day.input),
    output: tokenCount(day.output),
    reasoning: tokenCount(day.reasoning),
    cacheRead: tokenCount(day.cacheRead),
    cacheWrite: tokenCount(day.cacheWrite),
    cost: positiveOrZero(day.cost),
  }
}

/** One watermark, or undefined when the stored value is no longer one. */
function cleanMark(value: unknown): SeenMark | undefined {
  const mark = record(value)
  const at = timestamp(mark.at)
  return typeof mark.id === "string" && mark.id && at > 0 ? { id: mark.id, at } : undefined
}

/** Token parts, cleaned of anything a corrupt draft could hold. */
export function cleanTokens(value: unknown): Tokens {
  const tokens = record(value)
  const cache = record(tokens.cache)
  return {
    input: tokenCount(tokens.input),
    output: tokenCount(tokens.output),
    reasoning: tokenCount(tokens.reasoning),
    cache: { read: tokenCount(cache.read), write: tokenCount(cache.write) },
  }
}

/**
 * Entries the session has not contributed yet (plan semantics): after the
 * watermark entry when the list still contains it, id order when it does not.
 */
function unrecorded(entries: readonly TurnEntry[], watermark: string | undefined): readonly TurnEntry[] {
  if (watermark === undefined) return entries
  const at = entries.findLastIndex((entry) => entry.id === watermark)
  if (at >= 0) return entries.slice(at + 1)
  return entries.filter((entry) => entry.id > watermark)
}

/**
 * Record the steps a session added since its watermark and return a new
 * ledger; the input is never touched. Each entry lands in the day of its own
 * completion, and everything past the retention horizon — buckets and stale
 * watermarks alike — disappears, so replaying an expired session can only
 * ever add steps still inside the window.
 */
export function recordTurns(
  ledger: Ledger,
  sessionID: string,
  entries: readonly TurnEntry[],
  stamp: number,
): Ledger {
  if (!timestamp(stamp)) return ledger
  const watermark = cleanMark(record(ledger?.seen)[sessionID])
  const fresh = unrecorded(entries, watermark?.id)
  if (fresh.length === 0) return ledger
  const cutoff = dayKey(shiftDays(stamp, RETENTION_DAYS - 1))
  const days: Record<string, DayUsage> = {}
  for (const [key, bucket] of Object.entries(record(ledger?.days))) {
    if (key >= cutoff && isDayKey(key)) days[key] = cleanDay(bucket)
  }
  for (const entry of fresh) {
    const key = dayKey(timestamp(entry.time) || stamp)
    if (key < cutoff) continue
    const bucket = days[key] ?? { ...ZERO_DAY }
    const parts = cleanTokens(entry.tokens)
    bucket.input += parts.input
    bucket.output += parts.output
    bucket.reasoning += parts.reasoning
    bucket.cacheRead += parts.cache.read
    bucket.cacheWrite += parts.cache.write
    bucket.cost += positiveOrZero(entry.cost)
    days[key] = bucket
  }
  const seen: Record<string, SeenMark> = {}
  for (const [id, value] of Object.entries(record(ledger?.seen))) {
    const mark = cleanMark(value)
    if (mark && dayKey(mark.at) >= cutoff) seen[id] = mark
  }
  seen[sessionID] = { id: fresh[fresh.length - 1].id, at: stamp }
  return { version: 1, days, seen }
}

/** Sum of the buckets of the last `days` local days ending at `now`. */
export function periodTotals(ledger: Ledger, days: number, now: number): DayUsage {
  const total: DayUsage = { ...ZERO_DAY }
  const buckets = record(ledger?.days)
  for (let i = 0; i < days; i++) {
    const day = cleanDay(buckets[dayKey(shiftDays(now, i))])
    total.input += day.input
    total.output += day.output
    total.reasoning += day.reasoning
    total.cacheRead += day.cacheRead
    total.cacheWrite += day.cacheWrite
    total.cost += day.cost
  }
  return total
}

/** What one request (or a whole session) consumed: raw tokens and money. */
export type RequestUsage = { tokens: Tokens; cost: number }

/**
 * The latest user, synthetic or compaction request starts a group of steps.
 * Undefined when there is no assistant step to speak of.
 */
export function lastRequest(
  messages: readonly { type: string; tokens?: Tokens; cost?: number }[],
): RequestUsage | undefined {
  let from = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const type = messages[i]!.type
    if (type === "user" || type === "synthetic" || type === "compaction") {
      from = i + 1
      break
    }
  }
  const tokens: Tokens = { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }
  let cost = 0
  let steps = 0
  for (const message of messages.slice(from)) {
    if (message.type !== "assistant") continue
    steps++
    if (message.tokens) {
      const parts = cleanTokens(message.tokens)
      tokens.input += parts.input
      tokens.output += parts.output
      tokens.reasoning += parts.reasoning
      tokens.cache.read += parts.cache.read
      tokens.cache.write += parts.cache.write
    }
    cost += positiveOrZero(message.cost)
  }
  return steps === 0 ? undefined : { tokens, cost }
}

/** All tokens one day bucket holds. */
function dayTokens(day: DayUsage): number {
  return day.input + day.output + day.reasoning + day.cacheRead + day.cacheWrite
}

/** The label gutter: seven columns for the name, two spaces before the value. */
function head(label: string): string {
  return `${label.padEnd(7)}  `
}

/**
 * One aligned `in/out/reas/cache/$` row. Columns are one wider than the
 * widest `compact` value ("100.0M"), so the next label always keeps its
 * separating space.
 */
function detail(raw: Tokens, cost: number): string {
  const tokens = cleanTokens(raw)
  const cache = tokens.cache.read + tokens.cache.write
  const column = (value: number): string => compact(value).padEnd(7)
  return `in ${column(tokens.input)}out ${column(tokens.output)}reas ${column(
    tokens.reasoning,
  )}cache ${column(cache)}${money(cost)}`
}

/** Both period numbers live in fixed columns, so every `$` sits at the same depth. */
function period(label: string, totals: DayUsage): string {
  return `${head(label)}${field(compact(dayTokens(totals)), 7)} tok  ${field(money(totals.cost), 8)}`
}

/**
 * The dialog body: the last request, this session, and the three fixed
 * periods over the ledger, plus the shape of the last busy days. Values go
 * through the same formatters the bar uses, so the dialog and the bar can
 * never disagree about what a number looks like.
 */
export function usageLines(
  ledger: Ledger | undefined,
  now: number,
  request: RequestUsage | undefined,
  session: RequestUsage,
): string[] {
  const store = ledger ?? LEDGER_INITIAL
  const rows = [
    request ? `${head("request")}${detail(request.tokens, request.cost)}` : `${head("request")}—`,
    `${head("session")}${detail(session.tokens, session.cost)}`,
    period("today", periodTotals(store, 1, now)),
    period("week", periodTotals(store, 7, now)),
    period("month", periodTotals(store, 30, now)),
  ]
  const busy = Object.keys(record(store.days))
    .filter(isDayKey)
    .sort()
    .map((key) => dayTokens(cleanDay(record(store.days)[key])))
    .filter((total) => total > 0)
  if (busy.length > 0) rows.push(`${head("")}${sparkline(busy.slice(-10))}`)
  return rows
}
