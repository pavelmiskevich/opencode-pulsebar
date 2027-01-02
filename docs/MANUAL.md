# Manual

Everything pulsebar renders, where the numbers come from, and when they refresh.

Русская версия: [MANUAL.ru.md](./MANUAL.ru.md)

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

A reasoning depth is a variant id, and it prints as the word the host menu uses instead of the raw
id: `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max` become `None`, `Minimal`, `Low`,
`Medium`, `High`, `Extra high`, `Max` (`GPT-5/xhigh` → `GPT-5/Extra high`). Any other variant — a
style like `codex` — keeps its id. This matters because OpenCode exposes effort only through the
variant id: the host model catalog has no display title for variants.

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

One fixed slot, three phases. The mark tells you which number you are looking at:

| Mark | Phase | The number is | Color |
| --- | --- | --- | --- |
| `~` | live | a smoothed estimate updated every 250 ms while streaming | base |
| `✓` | settled | the average of the turn that just finished | muted |
| (blank) | idle | nothing is generating | faint `0` |

How it is measured:

- **Live.** Characters from `session.text.delta` are sampled on every tick (four times a second
  while streaming) and converted to tokens
  at a calibrated ratio, then smoothed with an exponential moving average (40% per sample).
  While the session is running, each 250 ms tick without text retains 60% of the previous
  estimate. In one second, 100 t/s falls to 60 → 36 → 21.6 → 12.96 t/s before rounding.
- **Calibration.** At every completed step the provider's `tokens.output` is compared with the
  characters that streamed, per **model and variant**: an exponential moving average (40%), starting
  at 4 chars/token, ignoring ratios outside `0.5…20` (a step with no usage or no text teaches
  nothing). Switch models mid-session and each keeps its own coefficient.
- **Settled average.** The bar divides the increase in output tokens by active generation time.
  It records each assistant message's token count when measurement starts. If you join a running
  session, earlier output is excluded. Windows without text, such as time spent waiting for a
  tool or a permission prompt, do not count toward generation time. If the final message list
  omits a step that streamed text, the bar estimates the whole turn from measured characters.
- **Resume.** A new turn replaces the settled number with a live one on the spot; nothing has to
  time out first.
- **Idle.** With no new text or final average, the estimate halves every second. A final
  average stays on screen for 30 seconds. At the first idle tick at or after that point
  it starts halving once a second until the bar returns to a dim `0`.
- Fixed field width: the segment is always 8 columns (`~1234 t/s` is the 4-digit exception).

Reasoning deltas are not counted as characters, so a reasoning-heavy model calibrates a little low;
the ratio window above keeps that inside sane bounds.

#### Speed statistics

The slot is clickable; `/pulsebar` opens the same thing from the keyboard. The dialog reports the
window the number came from — the averages of finished turns:

```text
Token speed
now   ~  62 t/s
avg      60 t/s
p50      58 t/s
p95      91 t/s
turns 14 of 20
▁▃▄▆▃█▂▄▄▃▁▅▅▃
```

- **Window.** Up to 20 turn averages per session, oldest first. A turn is recorded when it ends and
  its average is measurable; a turn that produced no output teaches the window nothing, and a value
  that cannot be a speed (zero, negative, non-finite) is dropped instead of stored.
- **Percentiles.** Nearest rank (`ceil(p · n)`, 1-based), so `p50` and `p95` name a turn that actually
  happened rather than a value invented between two turns. With a short window that is deliberately
  coarse: `p95` of a four-turn window is its fastest turn.
- **Sparkline.** One block per turn, scaled between the window's own low and high. A flat line means
  the turns measured alike (or there is only one turn) — not that nothing happened.
- **Lifetime.** The window lives in the plugin instance: it clears when you switch sessions and is
  gone when the TUI exits. Nothing is written to disk, and the bar's width is unaffected by all of it.
- **Failure mode.** If the host has no dialog API, or opening a dialog throws, the same text arrives as
  a toast; the bar keeps rendering either way.

### `+12 −3`

Uncommitted changes: the host's `vcs.status()` file statuses, additions and deletions summed.
Refreshed every 5 seconds and immediately when a turn finishes. The segment is only planned when
the tree is dirty. `+` green, `−` red.

### `124k tok`

Total tokens for the session (all pools), compacted: `950`, `12K`, `1.2M`.

#### Token usage statistics

The segment is clickable; `/tokens` opens the same dialog from the keyboard. It reports the last
request, this session and three fixed periods over a durable day-by-day ledger:

```text
Token usage
request  in 8.2K   out 1.4K   reas 907    cache 45K    $0.04
session  in 61K    out 12K    reas 3.0K   cache 541K   $1.83
today       1.2M tok     $2.59
week       10.2M tok    $21.44
month      19.4M tok    $40.71
         ▁▇▅▂█▁▆▄▁▃
```

- **Rows.** `request` sums the assistant steps after the last user message — computed live from the
  message list, never stored; it reads `—` while the session has no assistant step. `session` shows
  the host's session totals (tokens and reported cost). `today`, `week` and `month` sum the ledger's
  buckets of the last 1, 7 and 30 local days.
- **Ledger.** One bucket per local day — input, output, reasoning, cache read/write and cost — folded
  in at every turn settle from the steps that completed. It lives in the host's plugin storage, so it
  is durable across TUI restarts and shared by every running TUI. A session opened before the install
  contributes the steps its message list still holds: they fold in at its first settle; older history
  is simply not in it.
- **No double counting.** The ledger remembers, per session, the last message id it recorded and
  skips everything up to it. Two TUIs watching the same session, a settle that runs twice, a restart
  mid-session — each step is folded in exactly once.
- **Retention.** Buckets older than 92 local days are dropped as new ones are written.
- **Sparkline.** The last ten non-empty days, oldest on the left, scaled between the window's own low
  and high; the row is omitted while the ledger has no usage at all.
- **Scope.** One ledger for the whole plugin: every session it sees counts, whatever the project or
  the TUI.
- **Failure mode.** A host without plugin storage (or a store that throws) leaves the panel alive and
  the periods read zeros; a broken read still opens the dialog, with zero-shaped rows. As with
  `/pulsebar`, a host without the dialog API gets the same text as a toast.

### `cache  87%`

`cache.read / (input + cache.read + cache.write)` of session tokens — the share of the prompt that
was served from cache. 0 before the first turn; rendered dimmed at zero.

### `⏱ 3m 07s`

Wall time since the session was created. Precision shrinks as it grows: `45s` → `3m 07s` →
`2h 05m` → `1d 2h`. Zero-padded to keep the width stable.

### `$1.23`

`session.cost()` from the host when it reports non-zero, otherwise an estimate from the model's
price table and session tokens. The estimate charges reasoning tokens at the output rate.
The bar shows `$0.00` when neither source is available (common with local providers).

## Refresh cadence

| What | Every |
| --- | --- |
| Clock, speed sample, meter | 250 ms while a turn streams, 1 s idle |
| Speed phase at a turn boundary | the moment the host reports the session busy/idle |
| Calibration fold | each completed assistant step |
| Usage ledger fold | each turn settle, from the steps that completed |
| Diff stats (`vcs.status`) | 5 s, plus immediately at turn end |
| Everything else | host data events |

One adaptive timer — fast while the model talks, cheap while it does not — rebuilt on every
busy/idle edge, never two at a time.

## Reliability

The bar renders inside the host's shared footer slot, where a throwing render endangers the whole
TUI, not just the plugin. Three layers keep that from happening:

- **Segment guard.** Every value read from the host is computed behind a guard. A segment that
  throws hides itself and the line keeps its shape with a fixed fallback (`$0.00`, `0s`, a dim
  `0 t/s`). The host logs the first failure of each segment. It logs that segment again
  after more than five minutes without a failure in that segment.
- **Panel shutdown.** Three segment failures within 5 minutes stop every timer and hand the footer
  slot back to the host — a segment throwing on every render cannot keep hammering the interface.
  The shutdown reason goes to the log next to the individual failure reasons.
- **Hot-reload safety.** If the plugin is set up again without restarting the TUI, the previous
  instance's line and timers are retired synchronously before the new instance claims the slot, so
  a reload never duplicates the bar. The registry is keyed by a plugin version, so state from an
  older shape is dropped rather than inherited.

While everything is healthy this costs nothing: a guard is one try/catch per rendered value.

## Theming

Colors are resolved once per render from host theme tokens (`text.*`, `feedback.*`, `hue.*`) with
fallback chains, so any theme works. Custom palettes are planned (see issues).

## Known limitations

- Speed calibration needs a step to report usage; a provider that reports none leaves the model at
  the 4 chars/token default. A live estimate is still characters-per-token based, so multilingual
  output only becomes accurate after a few steps of that model.
- The settled average counts whole sampling windows: a tool call that starts inside the second where
  text stopped charges up to ~1 s of waiting to the turn.
- The statistics window describes one session in the current TUI run: up to 20 turn averages, cleared
  on session switch, never persisted. Percentiles over so few turns characterise that session, not the
  model. Clicking the slot needs mouse support in your terminal; `/pulsebar` is the keyboard path.
- Cost depends on host-reported costs or price tables; local providers without prices show `$0.00`.
- The usage ledger only knows the plugin's own lifetime: it folds in whatever completed steps the
  message list still shows — including in sessions opened before the install — covers every session
  the plugin has seen (across projects and TUIs), and keeps just the last 92 local days. Older usage
  is not in it. Clicking the token count needs mouse support; `/tokens` is the keyboard path.
- The panel shutdown is terminal for the running TUI: after 3 failures in 5 minutes the bar stays
  away until the TUI restarts — no automatic retry, by design.
- No configuration yet — segment visibility is decided by width, not by you (config is planned).
- Settings apply at TUI start: after install/update/remove, restart the TUI.
