# Token usage statistics (request / session / period) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show token usage per last request, per session and per period (today / 7 / 30 days) in a `/tokens` dialog, backed by a durable day-bucket ledger.

**Architecture:** A new pure module `src/lib/usage.ts` owns the ledger (day buckets + per-session messageID watermark) and the dialog text. `src/tui.tsx` stays thin: it opens `ctx.storage.store("pulsebar/usage")`, records closed turns on the existing busy→idle settle edge, and renders the dialog via `dialog.alert` with a toast fallback. The bar itself and the segment planner do not change.

**Tech Stack:** TypeScript, Solid (host plugin API only), `node --test` with `node:assert` (no frameworks).

**Spec:** `docs/superpowers/specs/2026-12-17-token-usage-stats-design.md`

## Global Constraints

- One line on the bar, never wrap; `src/lib/plan.ts` and `STATE_VERSION` are NOT touched.
- No subprocesses; host data only through `ctx.data.*`, `ctx.client`, `ctx.storage`.
- `src/lib/**` is pure: no `Date.now()`, no I/O — time arrives as a parameter; functions return new values.
- Every host read in `tui.tsx` sits in `try/catch` calling `noteFailure(name, error)`; a throw must hide/degrade the feature, never crash the bar.
- Render numbers only through `compact()` / `field()` / `money()` from `src/lib/format.ts`.
- Tests deterministic: inject `stamp`/`now`, fixed message ids.
- Checks before PR: `npm run typecheck && npm test`, both clean, results stated honestly.
- Commit messages in Russian (repo convention).
- Never touch `private/` (gitignored owner area).

## Review Focus

Spec-implied classes no single task's happy path covers — each line is pinned by a named test in the owning task:

1. The same closed turn settled twice (re-render, hot reload) or recorded from two TUI instances at once → ledger counts it exactly once (watermark re-checked inside the commit mutation). — Task 1 `watermark ignores ids already recorded`, Task 3 `settle records once, second settle adds nothing`.
2. Assistant message without `time.completed` or without `cost` (aborted/partial step) → skipped by the recorder or cost 0, no throw. — Task 3 `aborted step without completed time is not recorded`.
3. Host without `ctx.storage.store`, or `storage.store` throwing → the bar keeps rendering, `/tokens` still shows request/session rows with zero period rows. — Task 3 `panel renders and /tokens works without storage`.
4. A turn closing across a local-date boundary (two completed steps, different days) → each step lands in its own day bucket; `periodTotals` windows by local date. — Task 1 `entries land in the day of their own completion`, `periodTotals sums the last N local days`.
5. Fresh install: empty ledger, no messages → dialog shows zero-shaped rows and an em-dash request row, never throws, bar shape unchanged. — Task 2 `empty ledger renders zero-shaped rows`.

---

### Task 1: Ledger core — types, day keys, recording, period sums

**Files:**
- Create: `src/lib/usage.ts`
- Test: `test/usage.test.ts`

**Interfaces:**
- Consumes: `Tokens` from `src/lib/tokens.ts`.
- Produces (exact signatures used by Tasks 2–3):

```ts
export type DayUsage = { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number; cost: number }
export const ZERO_DAY: DayUsage
export type TurnEntry = { id: string; time?: number; tokens: Tokens; cost: number }
export type Ledger = { version: 1; days: Record<string, DayUsage>; seen: Record<string, string> }
export const LEDGER_INITIAL: Ledger
export const RETENTION_DAYS = 92
export function dayKey(stamp: number): string // local "YYYY-MM-DD"
export function recordTurns(ledger: Ledger, sessionID: string, entries: readonly TurnEntry[], stamp: number): Ledger
export function periodTotals(ledger: Ledger, days: number, now: number): DayUsage
```

- `recordTurns` semantics: `prev = ledger.seen[sessionID]`; new entries are those after the last entry whose `id === prev` (if `prev` is absent from the list: entries with `id > prev` lexicographically; no `prev`: all entries). Each new entry adds into `days[dayKey(entry.time ?? stamp)]`; `seen[sessionID]` moves to the last new entry id (unchanged when nothing new). Finally drop day keys `< dayKey(stamp - (RETENTION_DAYS - 1) * 86_400_000)` (ISO date keys sort chronologically as strings). Entries dated older than the cutoff are thereby never accumulated. Returns a new ledger; inputs untouched.
- `periodTotals` sums buckets for `dayKey(now - i * 86_400_000)`, `i = 0..days-1`.

- [ ] **Step 1: Write the failing tests in `test/usage.test.ts`**

Follow `test/stats.test.ts` style (`node:test`, `strict as assert`). Helper:

```ts
const tok = (input = 0, output = 0, reasoning = 0, read = 0, write = 0): Tokens =>
  ({ input, output, reasoning, cache: { read, write } })
const day = (iso: string, hour = 12) => new Date(`${iso}T${String(hour).padStart(2, "0")}:00:00`).getTime()
```

Tests (names and assertions pinned):
- `dayKey renders the local date` — `dayKey(day("2026-12-17")) === "2026-12-17"`.
- `entries land in the day of their own completion` — one ledger, two entries `time` on `"2026-12-16"` and `"2026-12-17"`, `stamp` on the 17th → `days["2026-12-16"].output === 20`, `days["2026-12-17"].output === 5`, cache/cost summed per bucket.
- `watermark ignores ids already recorded` — `recordTurns` twice with the same entries (second call starts from the first result) → ledger deep-equal to first result; also simulate the second TUI: second instance ledger = `recordTurns(LEDGER_INITIAL, …)` then feeding the same entries with `ledger.seen` from the first → totals unchanged.
- `watermark not in the list falls back to id order` — `seen = { a: "m2" }`, entries `["m2","m3","m4"]` → only `m3`,`m4` recorded; entries `["m1","m3"]` (m2 pruned, m1 < m2) → only `m3`.
- `retention drops buckets older than 92 local days` — record an entry dated `stamp - 92 * 86_400_000` (day before cutoff) → its bucket absent; dated 91 days back → present.
- `periodTotals sums the last N local days` — buckets today, yesterday, 8 days ago → `periodTotals(l, 1, now)` counts only today, `7` counts today+yesterday, `30` counts all three; missing buckets are zeros, not throws.
- `recordTurns keeps the input ledger untouched` — deep-freeze input, run, compare against a snapshot.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/usage.test.ts`
Expected: FAIL — cannot find module `../src/lib/usage.ts`.

- [ ] **Step 3: Implement `src/lib/usage.ts`**

Module doc-comment in the voice of `src/lib/stats.ts` (pure functions, caller owns state). `dayKey` builds the ISO date from local components (`getFullYear/getMonth/getDate`, month/day padded). `recordTurns` follows the semantics above; keep `ZERO_DAY` frozen; bucket creation from a per-call copy, never mutate `ZERO_DAY`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/usage.test.ts && npm run typecheck`
Expected: all pass, `tsc` clean.

- [ ] **Step 5: Commit**

```bash
git add src/lib/usage.ts test/usage.test.ts
git commit -m "Учёт токенов по дням: ledger с watermark и ретенцией 92 дней"
```

---

### Task 2: Request totals and dialog text

**Files:**
- Modify: `src/lib/usage.ts` (append)
- Test: `test/usage.test.ts` (append)

**Interfaces:**
- Consumes: Task 1 types; `compact`, `money` from `format.ts`; `sparkline` from `stats.ts`; `sumTokens`, `ZERO_TOKENS`, `Tokens` from `tokens.ts`.
- Produces (Task 3 uses exactly these):

```ts
export type RequestUsage = { tokens: Tokens; cost: number }
export function lastRequest(messages: readonly { type: string; tokens?: Tokens; cost?: number }[]): RequestUsage | undefined
export function usageLines(ledger: Ledger | undefined, now: number, request: RequestUsage | undefined, session: RequestUsage): string[]
```

- `lastRequest`: sum `tokens` fields and `cost` of assistant messages from the last user message (exclusive) to the end; `undefined` when the list has no assistant messages after it (or no assistant at all when there is no user message).
- `usageLines` shape (labels width 7, values through `compact`/`money`; cache column = `cacheRead + cacheWrite`; totals column = `sumTokens`):

```
request  in 8.2K   out 1.4K   reas 900    cache 43.5K  $0.043
session  in 61K    out 12K    reas 3K     cache 541K   $1.83
today    1.2M tok  $3.41
week     8.4M tok  $21.10
month    31.0M tok $77.20
         ▂▃▅▂▆▇▃▁▄▅
```

  `request` row shows `request  —` when `undefined`; `undefined` ledger reads as `LEDGER_INITIAL`; sparkline line = `sparkline` over the last 10 non-empty day buckets in chronological order, omitted when none. Rows are always the five `request/session/today/week/month`.

- [ ] **Step 1: Write the failing tests in `test/usage.test.ts` (append)**

- `lastRequest sums the turn after the last user message` — `[user, assistant(tok(10,5), cost 0.1), user, assistant(tok(100,20,5,1000,10), cost 0.4), assistant(tok(1,1), cost 0)]` → `{ input: 101, output: 21, reasoning: 5, cache: { read: 1000, write: 10 } }`, cost `0.4`.
- `lastRequest without any user message sums all assistant steps` — two assistant → both counted; `[]` and `[user]` → `undefined`.
- `lastRequest treats a missing cost as zero` — assistant without `cost` → `cost: 0`.
- `usageLines renders aligned rows` — fixed ledger (one day = today with known sums) + request/session fixtures → rows match `/^request\s+in 101\s+out 21\s+reas 5\s+cache 1\.0K\s+\$0\.400$/`, `/^session\s+in 61K.*\$\d/`, `/^today\s+1\.2K tok\s+\$3\.41$/`, week and month rows present.
- `usageLines renders an em-dash request row when there is no request yet` — first line matches `/^request\s+—$/`.
- `empty ledger renders zero-shaped rows` — `usageLines(undefined, now, undefined, { tokens: ZERO_TOKENS, cost: 0 })` → five rows, zeros everywhere (`in 0`, `$0.00`), no sparkline row, never throws.
- `sparkline covers the last ten non-empty days` — 12 day buckets → sparkline line present and 10 blocks long.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/usage.test.ts`
Expected: FAIL — `lastRequest`/`usageLines` not exported.

- [ ] **Step 3: Implement both functions in `src/lib/usage.ts`**

Align columns with a small `row(label, …)` helper built on `padEnd`/`compact`; reuse `sparkline` from `./stats.ts` (import), do not duplicate the blocks logic.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/usage.test.ts && npm run typecheck`
Expected: all pass, `tsc` clean.

- [ ] **Step 5: Commit**

```bash
git add src/lib/usage.ts test/usage.test.ts
git commit -m "Текст диалога токенов: запрос, сессия, период, спарклайн по дням"
```

---

### Task 3: Wire the ledger into the plugin — record on settle, `/tokens`, click

**Files:**
- Modify: `src/tui.tsx` (imports after line 34; storage init after the `sessionID` memo; `recordUsage` + call inside `settledInput` (~line 294); `openUsage` next to `openStats` (~line 518); second command in the keymap layer (~line 529); `onMouseUp` on the `tok` segment (~line 606))
- Test: `test/tui-usage.test.ts`

**Interfaces:**
- Consumes: Task 1 `LEDGER_INITIAL`, `Ledger`, `TurnEntry`, `recordTurns`; Task 2 `lastRequest`, `usageLines`, `RequestUsage`.
- Produces: host-visible behavior only — slash command `/tokens` (id `pulsebar.usage`), dialog title `"Token usage"`, storage key `"pulsebar/usage"`.

- [ ] **Step 1: Write the failing tests in `test/tui-usage.test.ts`**

Clone the mount harness from `test/tui-speed.test.ts` (it transpiles and mounts the real `src/tui.tsx`). Extend the ctx mock:

```ts
const ledger = { version: 1 as const, days: {}, seen: {} }
// ctx additions:
storage: { store: (_key: string, opts: { initial: typeof ledger }) => [ledger, async (m: (d: typeof ledger) => void) => void m(ledger)] },
// data.session.get returns { time: { created: 0 }, tokens: {...} }; data.session.cost returns 0;
// data.session.message.list returns the current messages signal;
// keymap.layer stores commands by slash name (reuse the existing capture, also grab "tokens").
```

Messages fixture: after the settle, `[{ type: "user" }, { type: "assistant", id: "m1", tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 1000, write: 0 } }, cost: 0.5, time: { completed: Date.now() } }]`. Drive busy→idle exactly as `tui-speed.test.ts` does (status signal + mocked `Date`/`setInterval`).

Tests (names pinned):
- `settle records completed steps into today's bucket` — after one busy→idle cycle `ledger.days[<today>].output === 20`, `input === 100`, `cost === 0.5`, `ledger.seen` has the session id → `"m1"`.
- `settle records once, second settle adds nothing` — drive a second no-op busy→idle cycle with the same messages → bucket totals unchanged (covers Review Focus 1 through the wiring).
- `aborted step without completed time is not recorded` — same fixture with `time: {}` → `days` stays empty, no throw surfaces.
- `panel renders and /tokens works without storage` — ctx without `storage` → mount renders, running the captured `/tokens` command opens `dialog.alert` with title `"Token usage"` and the message contains `today` and `$0.00` (period rows zero).
- `tokens slash command opens the usage dialog` — with storage: run the captured `tokens` command → dialog message matches `/^request\s+in 100\s+out 20/` and contains `/^today\s+1\.1K tok\s+\$0\.500$/m`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test test/tui-usage.test.ts`
Expected: FAIL — `/tokens` command not found / `ledger.days` empty.

- [ ] **Step 3: Implement the wiring in `src/tui.tsx`**

- Import block: `import { LEDGER_INITIAL, lastRequest, recordTurns, usageLines, type Ledger, type RequestUsage, type TurnEntry } from "./lib/usage.ts"`.
- Storage init (after the `sessionID` memo, so a broken host counts one failure, not a crash):

```ts
let usageStore: readonly [Ledger, (m: (draft: Ledger) => void) => Promise<void>] | undefined
try {
  usageStore = props.ctx.storage.store<Ledger>("pulsebar/usage", { initial: LEDGER_INITIAL })
} catch (error) {
  noteFailure("usage", error)
}
```

- `recordUsage(stamp: number)`: read `props.ctx.data.session.message.list(sessionID())`, map assistant messages **with `time?.completed`** to `TurnEntry` (`id: String(m.id)`, `time: Number(m.time.completed)`, full `tokens` copy like the `step` memo does, `cost: m.cost ?? 0`); then `usageStore[1]((draft) => { Object.assign(draft, recordTurns(draft, id, entries, stamp)) }).catch((error) => noteFailure("usage", error))`. The re-check of `seen` happens inside the mutation against the shared draft — that is the two-TUI dedup, keep `recordTurns` (Task 1) as the only mutator.
- Call `recordUsage(stamp)` inside `settledInput` when a turn existed, next to `setTurns(...)`; it runs under `tick`'s try/catch, do not add a new interval or subscription (AGENTS rule 6).
- `openUsage()`: mirrors `openStats` — build `{ tokens, cost }` for session (`session()?.tokens ?? ZERO_TOKENS`, `props.ctx.data.session.cost(id)`), `lastRequest(messages())`, `usageLines(usageStore?.[0], Date.now(), request, session).join("\n")`; build inside try → `noteFailure("usage", error)` on throw; dialog `alert({ title: "Token usage", message })` with the same `.catch(() => tell(message))` + sync `catch` fallback as `openStats` (line ~518).
- Keymap: second command `{ id: "pulsebar.usage", title: "Show token usage statistics", group: "pulsebar", slash: { name: "tokens" }, run: openUsage }` in the existing `mode: "global"` layer.
- `tok` segment: add `onMouseUp={openUsage}` to the `<text>` at ~line 606; colors/width untouched.

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test test/tui-usage.test.ts && npm run typecheck && npm test`
Expected: all pass, `tsc` clean, full suite green.

- [ ] **Step 5: Commit**

```bash
git add src/tui.tsx test/tui-usage.test.ts
git commit -m "Статистика токенов в плагине: запись на закрытии хода, /tokens, клик по сегменту"
```

---

### Task 4: Documentation and final checks

**Files:**
- Modify: `README.md`, `README.ru.md` (commands/segments lists), `docs/MANUAL.md`, `docs/MANUAL.ru.md` (new usage-statistics subsection), `CHANGELOG.md` (entry under Unreleased, follow the file's existing format)

**Interfaces:**
- Consumes: shipped behavior from Task 3.
- Produces: nothing executable.

- [ ] **Step 1: Write the docs**

Mirror the existing README/MANUAL structure in both languages. Must state: `/tokens` (and click on the `N tok` segment) opens the usage dialog with request/session/today/week/month; the period ledger starts counting at install time, is stored in the host's plugin storage, dedupes per message watermark, keeps the last 92 days; period covers all sessions seen by this plugin; `/pulsebar` stays speed-only. No mention of AI tools anywhere.

- [ ] **Step 2: Verify the whole gate**

Run: `npm run typecheck && npm test`
Expected: clean. Then `git diff` review: `src/lib/plan.ts`, `test/plan.test.ts`, `STATE_VERSION` and segment rendering unchanged except `onMouseUp`.

- [ ] **Step 3: Commit**

```bash
git add README.md README.ru.md docs/MANUAL.md docs/MANUAL.ru.md CHANGELOG.md
git commit -m "Документация: статистика токенов /tokens и дневный ledger"
```

---

**After the last task:** run the pre-push gate from AGENTS.md (`gitleaks git` over the branch + diff scan for `ghp_`, `github_pat_`, `sk-`, `AKIA`, `.env`), then push and open the PR against `main` with the standard Russian template and the source label.
