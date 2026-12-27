# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Host read errors during startup and updates now count once per failed read. If the cost
  is unavailable the bar shows `$0.00`. If the branch is unavailable only its label disappears.
- The uncommitted-diff segment hides itself when the repository path is missing or unreadable,
  instead of holding a stale `+N −N`; rejected VCS requests and path reads now count toward
  the panel shutdown like every other segment. A late answer that belongs to a directory the bar
  left behind, or that arrives after the panel stopped, is dropped instead of shown or counted.
- Typing `/pulsebar` now opens speed statistics from the prompt on both the home screen
  and the session screen.
- Finishing a turn now keeps its average on screen for 30 seconds and preserves the
  `/pulsebar` history until the session changes. Turns shorter than 250 ms count too.

### Changed

- Russian user documentation is a first-class citizen: `docs/MANUAL.ru.md` joins `README.ru.md`,
  every user-facing doc cross-links its English counterpart, and the English text is named the
  source of truth (the changelog stays English-only on purpose — see CONTRIBUTING).
- Speed segment now reads three ways: `~` while an estimate is being measured, `✓` for the average
  the finished turn settled on, and a dim `0` when nothing is generating. Resuming a turn replaces
  a settled number immediately instead of waiting for it to fade.
- Chars-per-token is calibrated from the usage each completed step reports, per model and variant
  (starts at 4, ignores steps without usage and impossible ratios), so the live number stops
  guessing for models that tokenize differently.
- The per-turn average divides output tokens by the time the model actually generated: sampling
  windows that carried no text — shell commands, edits, permission waits — are left out, so a
  tool-heavy turn is no longer scored as a slow one.

### Added

- Token usage statistics on demand: click the `N tok` segment or run `/tokens` to see the last
  request, this session and exact `today` / `week` / `month` totals, with a sparkline of the last
  busy days. Periods come from a durable day-bucket ledger in the host's plugin storage: it folds
  completed steps in at every turn settle — also in sessions opened before the install, from the
  steps their message list still shows — counts each step exactly once across running TUIs
  (per-session message watermark), covers every session the plugin sees and keeps the last 92
  local days. The bar gains no new segment; `/pulsebar` stays speed-only.
- Resilience: every segment computes behind a guard — a throw hides only that segment (the line
  keeps its shape with fixed fallbacks) and logs its reason once; 3 segment failures within
  5 minutes stop all timers and release the footer slot. Hot reload retires the previous instance
  (line and timers) synchronously before the new one claims the slot, so a reload cannot duplicate
  the bar.
- Adaptive tick: 250 ms while a turn streams (4 Hz speed sampling), 1 s when idle; the interval is
  rebuilt on busy/idle edges instead of one fixed 1 s timer.
- Reasoning depth in the model segment: a depth variant id reads as a word — `GPT-5/xhigh` renders
  as `GPT-5/Extra high` (None / Minimal / Low / Medium / High / Extra high / Max). Other variants
  keep their id (`GPT-5/codex`); `default` still adds nothing.
- Speed statistics on demand: click the `⚡` slot or run `/pulsebar` to see `avg`, `p50` and `p95`
  over the last 20 turn averages, with a sparkline of the window. The line itself does not change
  shape — the numbers are pulled up on request.
- Unit tests for calibration, turn accounting and the live/settled/idle transitions, for the
  statistics window and dialog text, for the reasoning-depth labels, for the failure window and
  shutdown limit and for the hot-reload instance registry, for the day-bucket usage ledger and the
  token-usage dialog (including the plugin wiring of `/tokens`), and for source encoding.

[Unreleased]: https://github.com/pavelmiskevich/opencode-pulsebar/compare/v0.1.0...HEAD

## [0.1.0] — 2026-12-05

First public release.

### Added

- One adaptive status line for the OpenCode TUI (plugin API v2, slot `app`).
- Segments: model/variant, running/retry status, project folder, git branch, context meter with
  `used/limit` detail, live token speed, uncommitted diff `+N −N` (host VCS status, no git
  subprocess), total tokens, cache hit %, session age, session cost (reported or estimated).
- Layout planner: optional segments drop by priority as the terminal narrows; the meter widens
  when there is spare room; the bar always fits one line.
- Jitter-free numbers: fixed-width fields, zero-padded time, shared formatters for planning and
  rendering, stable `~` speed slot.
- Speed estimator: character-stream sampling smoothed by EMA; live values marked `~`; settled
  values fade and dim instead of blinking off.
- Pure tested core (`format`, `rate`, `plan`, `tokens`) with unit tests; typecheck + tests in CI.
- EN + RU documentation.

[0.1.0]: https://github.com/pavelmiskevich/opencode-pulsebar/releases/tag/v0.1.0
