# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Click `N tok` or run `/tokens` for the latest request, session totals and daily, weekly and
  monthly usage. The plugin records visible completed steps when a session opens, as each step
  finishes and at turn end. It remembers the last recorded message per session across restarts
  and TUIs. Daily totals and message IDs share a 92-day calendar window. When a step has no
  reported cost, the plugin estimates it from that model's prices.
- Tests cover the daily usage ledger, the token dialog and its keyboard and mouse controls.

## [0.2.0] - 2027-01-02

### Fixed

- Invalid time, speed and meter readings keep their zero shapes. Missing token counters
  no longer invalidate the rest of the usage totals.
- Host read errors during startup and updates now count once per failed read. If the cost
  is unavailable the bar shows `$0.00`. If the branch is unavailable only its label disappears.
- When the host reports no cost, the estimate now includes reasoning tokens at the output rate.
- The uncommitted-diff segment hides itself when the repository path is missing or unreadable,
  instead of holding a stale `+N −N`; rejected VCS requests and path reads now count toward
  the panel shutdown like every other segment. A late answer that belongs to a directory the bar
  left behind, or that arrives after the panel stopped, is dropped instead of shown or counted.
- The diff refreshes as soon as a turn finishes, even between ticks. If a request is still
  running, the bar queues one follow-up.
- Changing directories clears the diff and starts a fresh request immediately. VCS polling
  pauses on the home screen.
- Typing `/pulsebar` now opens speed statistics from the prompt on both the home screen
  and the session screen.
- Switching sessions clears the previous session's retry indicator.
- Finishing a turn now keeps its average on screen for 30 seconds and preserves the
  `/pulsebar` history until the session changes. Turns shorter than 250 ms count too.
- The planner now pays the cells the renderer really charges — icons, emoji, CJK and other wide
  glyphs included — so the bar keeps one line at every width that fits it instead of wrapping to
  a second (#27, #15). The table matches how OpenTUI itself measures a line: emoji pictographs,
  keycaps and flags are wide, variation selectors and other invisibles cost nothing, a combining
  mark joins its base for free, and a leading mark that would shift the text is paid for.

### Changed

- Russian user documentation is a first-class citizen: `docs/MANUAL.ru.md` joins `README.ru.md`,
  every user-facing doc cross-links its English counterpart, and the English text is named the
  source of truth (the changelog stays English-only on purpose — see CONTRIBUTING).
- Speed segment now reads three ways: `~` while an estimate is being measured, `✓` for the average
  the finished turn settled on, and a dim `0` when nothing is generating. Resuming a turn replaces
  a settled number immediately instead of waiting for it to fade.
- Chars-per-token is calibrated from the usage each completed step reports, per model and variant
  (starts at 4, ignores steps without usage and impossible ratios), so the live number stops
  guessing for models that tokenize differently. Text is matched by message ID. A new model or
  variant uses its own ratio even before it reports usage.
- The per-turn average divides output tokens by the time the model actually generated: sampling
  windows that carried no text — shell commands, edits, permission waits — are left out, so a
  tool-heavy turn is no longer scored as a slow one. Only output added after measurement
  starts counts, including when joining a running session.

### Added

- Resilience: every segment computes behind a guard — a throw hides only that segment (the line
  keeps its shape with fixed fallbacks) and logs its reason once until the segment goes more
  than five minutes without failing. Three segment failures within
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
  shutdown limit and for the hot-reload instance registry, and for source encoding.

[Unreleased]: https://github.com/pavelmiskevich/opencode-pulsebar/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/pavelmiskevich/opencode-pulsebar/compare/v0.1.0...v0.2.0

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
