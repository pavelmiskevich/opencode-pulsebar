# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
