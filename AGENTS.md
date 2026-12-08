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
- `src/lib/guard.ts` — failure window, panel-shutdown limit, tick pacing. Pure.
- `src/lib/instance.ts` — hot-reload instance registry (the `globalThis` side lives in `tui.tsx`).
  Pure.

## Rules

1. One line always. Optional segments drop by priority; never wrap, never truncate required ones.
2. Jitter-free: numbers render through `field()`/`compact()`/`fmtRate()`/`duration()`.
3. No subprocesses. Diff and branch come from host APIs (`vcs.*`) only.
4. Theme tokens with fallback chains only — never hardcode colors.
5. Segments render from session start with zeros; the shape must not change on first data.
6. Timers: one adaptive tick (250 ms streaming / 1 s idle) in a single `createEffect` rebuilt on
   busy/idle edges; `onCleanup` owns the interval. It stops when the panel is down or retired.
7. Segments degrade, never crash: host reads go through the `run()` wrapper in the plan memo; a
   throw hides that segment (shape-preserving fallback), logs its reason once and counts a failure
   in `guard.ts`; 3 failures in 5 minutes stop the whole panel and release the footer slot.
8. Hot reload: `Plugin.define` claims the instance via `instance.ts` before claiming the slot, and
   retires the previous instance synchronously; `STATE_VERSION` changes with the entry shape.
9. Pure modules: no `Date.now()` inside `src/lib` (pass values in) — tests must be deterministic.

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
