# Engineering notes (for humans and agents)

Non-negotiables for this repo; the user-facing docs live in README/MANUAL.

## Architecture

- `src/tui.tsx` — the only file touching Solid/host APIs. Keep it thin: signals, memos, events.
- `src/lib/format.ts` — every visual formatter. Used for width planning AND rendering; never
  reformat the same value twice with different code.
- `src/lib/plan.ts` — pure segment packer. New segment ⇒ new `PlanInput` field + priority slot +
  planner tests. The bar must fit one line at width 0 without crashing.
- `src/lib/rate.ts` — speed math (sample + EMA + fade). Pure.
- `src/lib/tokens.ts` — token pool math. Pure.

## Rules

1. One line always. Optional segments drop by priority; never wrap, never truncate required ones.
2. Jitter-free: numbers render through `field()`/`compact()`/`fmtRate()`/`duration()`.
3. No subprocesses. Diff and branch come from host APIs (`vcs.*`) only.
4. Theme tokens with fallback chains only — never hardcode colors.
5. Segments render from session start with zeros; the shape must not change on first data.
6. Timers: one 1 s tick today. If a faster tick is added, gate it to streaming and clean it up in
   `onCleanup`.
7. Anything guardable should degrade: if a future segment can throw, wrap it and drop just that
   segment (see issue on per-segment guards).
8. Pure modules: no `Date.now()` inside `src/lib` (pass values in) — tests must be deterministic.

## Checks before every PR

```sh
npm run typecheck && npm test
```

Both must be clean; results stated honestly in the PR.

## Local-only area (`private/`, gitignored)

The owner keeps a live single-file status line plus handoff notes and config backups under
`private/` in this working tree. It is ignored on purpose and will not exist in a fresh clone:

- never commit, publish or reference it from `src/`, docs, tests or CI;
- never rewrite it as part of a public change — it is the owner's working copy;
- if you need a scratch plugin to try something, make your own throwaway copy outside the repo.

Public code lives in `src/` only. A PR must be complete with `private/` absent.
