# Manual

Everything pulsebar renders, where the numbers come from, and when they refresh.

## Layout

The bar is a single line. A layout planner (`src/lib/plan.ts`) measures the rendered text of every
candidate segment and packs them left to right, with cost pinned to the right edge:

- **Always rendered**: model label, status dot, context meter, speed, cost.
- **Added while they fit**, in priority order: elapsed time, uncommitted diff, branch, folder,
  total tokens, cache %, the `used/limit` context detail.
- If spare room remains, the context meter widens from 8 to 12 blocks.

Because rendered text and measured width come from the same formatter calls, the planner and the
pixels can never disagree — that class of bug is why many status lines flicker on resize.

## Segments

### `[Model/variant]`

Taken from the last assistant step with output, resolved against the host model list. The name is
shortened (trailing ` (N)` counters stripped, max three words). The variant is appended as
`/variant` unless it is `default` or absent.

### `●` / `● retry`

`●` while the session status is `running`. If a `session.status` retry event arrives, the dot turns
amber and gains the word `retry` until the next non-retry status.

### `📁 folder`

The last path component of the current location's directory.

### `⎇ branch`

`ctx.data.location.vcs.info()` — the host's cached VCS info. No `git` process is ever spawned.

### Context meter `▰▰▰▰▱▱▱▱ 62% 124k/200k`

Context usage = tokens of the last step (input + output + reasoning + cache read + cache write)
divided by the model's context limit. Colors: green `< 60%`, amber `60–84%`, red `≥ 85%`. The
`used/limit` detail is appended when the width allows. Before the first measurement the meter
renders zeros — the line shape never changes.

### `⚡ ~ 62 t/s`

Output speed: streamed characters are sampled each second, converted at 4 chars/token
(conservative default; calibration against exact usage stats is planned), smoothed with an
exponential moving average (40% weight on each sample).

- `~` prefix — the value is live.
- When the turn ends the value fades by half each second instead of snapping to zero, then renders
  dimmed at zero.
- Fixed field width: the segment is always 8 columns (`~1234 t/s` is the 4-digit exception).

Calibration of chars-per-token and per-turn averages are tracked as open issues.

### `+12 −3`

Uncommitted changes: the host's `vcs.status()` file statuses, additions and deletions summed.
Refreshed every 5 seconds and immediately when a turn finishes. The segment is only planned when
the tree is dirty. `+` green, `−` red.

### `124k tok`

Total tokens for the session (all pools), compacted: `950`, `12K`, `1.2M`.

### `cache  87%`

`cache.read / (input + cache.read + cache.write)` of session tokens — the share of the prompt that
was served from cache. 0 before the first turn; rendered dimmed at zero.

### `⏱ 3m 07s`

Wall time since the session was created. Precision shrinks as it grows: `45s` → `3m 07s` →
`2h 05m` → `1d 2h`. Zero-padded to keep the width stable.

### `$1.23`

`session.cost()` from the host when it reports non-zero, otherwise an estimate from the model's
price table × session tokens. `$0.00` when neither is available (common with local providers).

## Refresh cadence

| What | Every |
| --- | --- |
| Clock, speed sample, meter | 1 s tick |
| Diff stats (`vcs.status`) | 5 s, plus immediately at turn end |
| Everything else | host data events |

One timer, cheap memos — the bar is not measurably slower than the footer it sits next to.

## Theming

Colors are resolved once per render from host theme tokens (`text.*`, `feedback.*`, `hue.*`) with
fallback chains, so any theme works. Custom palettes are planned (see issues).

## Known limitations

- Speed is character-based until usage-calibrated; multilingual output skews it.
- Cost depends on host-reported costs or price tables; local providers without prices show `$0.00`.
- No configuration yet — segment visibility is decided by width, not by you (config is planned).
- Settings apply at TUI start: after install/update/remove, restart the TUI.
