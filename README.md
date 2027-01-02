# opencode-pulsebar

**One adaptive status line for the [OpenCode](https://opencode.ai) TUI.** It reads like a heartbeat —
model, context, live token speed, uncommitted diff, branch, cost — and reshapes itself to fit any
terminal width, with zero configuration.

```text
[GPT-5/codex] ● 📁 my-app ⎇ main ▰▰▰▰▰▰▱▱▱▱▱▱  62% 124K/200K ⚡ ~ 62 t/s +12 −3 124K tok cache  87%      ⏱ 3m 07s $1.23
```

On a narrow terminal the same session degrades gracefully — the important parts stay, the rest drop:

```text
[GPT-5/codex] ▰▰▰▰▰▰▱▱  62% ⚡ ~ 62 t/s $1.23
```

> Read this in Russian: [README.ru.md](https://github.com/pavelmiskevich/opencode-pulsebar/blob/v0.2.0/README.ru.md)

## Why it is different

- **One line that fits.** A layout planner measures every candidate segment and packs the line to
  the pixel. No config, no wrapping, no clipped text — resize the terminal and watch it re-flow.
- **The line never jumps.** Numeric fields have fixed shapes and shared formatters, so a value
  ticking from `9` to `100` does not shift everything next to it.
- **Token speed you can believe.** `⚡ ~ 62 t/s` is measured, not guessed: chars-per-token is
  calibrated per model from the usage each completed step reports. `~` means the number is being
  measured right now; when the turn ends it settles to **that turn's average** with `✓` — and that
  average ignores the time spent waiting on tools, so a long shell run does not deflate it. Nothing
  is generated — a dim `0`.
- **Stats one click away.** Click the `⚡` slot — or run `/pulsebar` — and the bar opens a dialog with
  the session's speed window: the last 20 turn averages as `avg`, `p50` and `p95`, plus a sparkline of
  the turns. The line stays one line; the numbers are asked for, never shouted.
- **Token usage, also one click away.** Click the `N tok` segment — or run `/tokens` — for the last
  request, this session, and exact today / 7-day / 30-day totals from a day-by-day ledger kept in the
  host's plugin storage: it survives restarts, counts every step exactly once even across two running
  TUIs, and keeps the last 92 days. The bar itself gains no new segment.
- **Uncommitted changes without spawning git.** `+12 −3` comes from the host's VCS status —
  no subprocesses from the TUI, no polling cost beyond one host call per 5 seconds.
- **Model variant and retry state.** The bar shows `model/variant` (e.g. `GPT-5/codex`)
  and displays `● retry` while the provider retries a request. Reasoning depth reads as a
  word — `GPT-5/Extra high`, never a raw `xhigh`.
- **Colors from your theme.** Everything is pulled from OpenCode v2 theme tokens with fallbacks —
  any theme, correct contrast, nothing hardcoded.
- **Tested core.** Formatting, speed estimation and the layout planner are pure modules with unit
  tests (`node --test`); CI runs typecheck + tests on every push.
- **Degrades instead of crashing.** A broken segment hides itself and the line keeps its shape;
  repeated failures take the bar down gracefully — timers stop, the footer slot is released —
  instead of dragging the TUI down with it. A hot reload never duplicates the bar.

## Install

Requires OpenCode ≥ 2.4 (TUI plugin API v2).

```sh
opencode plugin add opencode-pulsebar@latest
```

Or add it to your global `cli.json` (TUI-only plugins live there):

```jsonc
// ~/.config/opencode/cli.json
{
  "plugins": ["opencode-pulsebar"]
}
```

Restart the OpenCode TUI. That is it — there is nothing to configure.

> Updating: `opencode plugin update opencode-pulsebar` (or `@latest` re-resolve).
> Removing: `opencode plugin remove opencode-pulsebar` — then reload the TUI.
> If you are migrating from a hand-copied status line under `~/.config/opencode/plugins/`,
> delete that folder afterwards so two bars do not stack.

## What the segments mean

| Segment | Meaning |
| --- | --- |
| `[GPT-5/codex]` | Model and active variant; reasoning depth reads as a word (`GPT-5/Extra high`), `default` hidden |
| `●` / `● retry` | Session running / provider is retrying |
| `📁 my-app` | Current project folder |
| `⎇ main` | Git branch |
| `▰▰▰▰▱▱▱▱ 62%` | Context window usage (green → amber ≥60% → red ≥85%) |
| `124K/200K` | Used / total context tokens (shown when there is room) |
| `⚡ ~ 62 t/s` | Speed: `~` live estimate while streaming, `✓` the finished turn's average, dim `0` when idle — click it for the session's stats |
| `+12 −3` | Uncommitted changes (additions / deletions) |
| `124K tok` | Total tokens this session — click it for the token usage dialog |
| `cache  87%` | Share of the prompt served from cache |
| `⏱ 3m 07s` | Session age |
| `$1.23` | Session cost (reported, or estimated from token prices) |

Full details: [docs/MANUAL.md](https://github.com/pavelmiskevich/opencode-pulsebar/blob/v0.2.0/docs/MANUAL.md) ([RU](https://github.com/pavelmiskevich/opencode-pulsebar/blob/v0.2.0/docs/MANUAL.ru.md)) ·
Changelog: [CHANGELOG.md](https://github.com/pavelmiskevich/opencode-pulsebar/blob/v0.2.0/CHANGELOG.md)

## Speed stats on demand

The speed slot is an entry point, not a poster. Click it, or type `/pulsebar`, and the host shows the
window the number came from — the averages of the last 20 finished turns:

```text
Token speed
now   ~  62 t/s
avg      60 t/s
p50      58 t/s
p95      91 t/s
turns 14 of 20
▁▃▄▆▃█▂▄▄▃▁▅▅▃
```

- `now` is the same number the bar shows, with the same `~` / `✓` mark.
- `avg` is the mean of the window; `p50` and `p95` are nearest-rank percentiles, so they name a turn
  that really happened instead of inventing a value between two turns.
- The sparkline is the window itself, oldest on the left, scaled to its own low and high — the shape
  of the session, not a fixed axis.
- Nothing measured yet? The dialog says so instead of showing a page of zeros.

The window holds 20 turn averages per session, resets when you switch sessions, and ignores turns
that produced no output. It costs nothing to keep and never widens the line.

## Token usage on demand

The token count is an entry point too. Click it, or type `/tokens`, and the bar opens where the
tokens went — the last request, this session, and three fixed periods:

```text
Token usage
request  in 8.2K   out 1.4K   reas 907    cache 45K    $0.04
session  in 61K    out 12K    reas 3.0K   cache 541K   $1.83
today       1.2M tok     $2.59
week       10.2M tok    $21.44
month      19.4M tok    $40.71
         ▁▇▅▂█▁▆▄▁▃
```

- `request` is the turn you just ran, summed live from the message list; `session` is the host's
  session totals. Neither is stored anywhere.
- `today`, `week` and `month` sum a durable ledger: one bucket per local day, folded in when a turn
  settles. It covers every session the plugin sees — any project, several TUIs at once, each step
  counted once — survives TUI restarts, and keeps the last 92 days. A session opened before the
  install still contributes the steps its message list holds: they fold in at its first settle.
- The sparkline is the last ten days the ledger saw, oldest on the left, scaled to its own low and
  high.
- `/pulsebar` stays the speed dialog; `/tokens` is the usage one. A host without plugin storage
  just shows zeros for the periods — the bar never notices.

## How it compares

Honest snapshot (Dec 2026) against the other OpenCode status-line plugins we know of:

| | **pulsebar** | [rashidrazak/opencode-status-line](https://github.com/rashidrazak/opencode-status-line) | [JdAlix/opencode-hud](https://github.com/JdAlix/opencode-hud) | typical minimal bars |
| --- | --- | --- | --- | --- |
| One line, auto-fits width | ✅ | ❌ wide, manual | ❌ fixed 2–3 rows | ➖ |
| Model + **variant** + reasoning depth | ✅ | ❌ | ❌ | ❌ |
| Git branch + folder | ✅ | ❌ | ➖ project only | ❌ |
| Uncommitted `+N −N` without spawning git | ✅ | ✅ | ❌ | ❌ |
| Retry visibility | ✅ | ❌ | ❌ | ❌ |
| Live token speed, jitter-free shape | ✅ | ✅ | ❌ | ✅ |
| Per-turn average with tool time excluded | ✅ | ✅ | ❌ | ❌ |
| Chars-per-token calibrated from usage | ✅ | ✅ | ❌ | ❌ |
| Calibration per model **and variant** (one session, many models) | ✅ | ❌ one meter per session | ❌ | ❌ |
| Live / settled / idle in one 8-column slot | ✅ | ➖ two figures side by side | ❌ | ❌ |
| Speed stats (avg / p50 / p95) | ✅ on click, the line stays as narrow as it was | ✅ inline `avg · mean · p95`, plus a dialog | ❌ | ❌ |
| Zero config needed | ✅ | ❌ | ❌ | ✅ |
| Docs in EN + RU | ✅ | ❌ | ❌ | ❌ |
| Pure tested core + CI | ✅ | ✅ | ❌ | ❌ |
| One-command install (`opencode plugin add`) | ✅ | ❌ clone | ❌ clone | ➖ |
| Segment breadth (todos, shell count, usage limits…) | growing | ✅ widest | ✅ agents panel | ➖ |

Trade-offs we own: pulsebar is younger and shows fewer exotic segments today — the breadth gap is
on the roadmap (see [issues](https://github.com/pavelmiskevich/opencode-pulsebar/issues)). Their
speed maths is deeper than ours (per-class ratios, a decode clock built from stream boundaries,
`avg · mean · p95` inline plus a dialog over 500 stored samples); ours fits one adaptive line with no
configuration and opens the same kind of numbers only when you ask. What you get
from us is a bar that is always correct for your terminal width and never moves under you.

## Roadmap

- Resilience — per-segment guards, auto-disable, adaptive tickers — shipped (was
  [#3](https://github.com/pavelmiskevich/opencode-pulsebar/issues/3))
- Planned next: JSON configuration (global + project) with validation and warning toasts, custom
  palettes and segment overrides, running shell counter, multi-slot placement.

Ideas and PRs are welcome — see [CONTRIBUTING.md](https://github.com/pavelmiskevich/opencode-pulsebar/blob/v0.2.0/CONTRIBUTING.md).

## Development

```sh
npm ci
npm run typecheck   # tsc --noEmit, strict
npm test            # node --test on the pure modules
```

The plugin entry is `src/tui.tsx` (exported as `./tui`); everything worth testing lives in
`src/lib/`. See [CONTRIBUTING.md](https://github.com/pavelmiskevich/opencode-pulsebar/blob/v0.2.0/CONTRIBUTING.md).

## Troubleshooting

- **No bar after install** — restart the TUI (plugin lists are read at startup).
- **Two bars** — an older hand-copied plugin in `~/.config/opencode/plugins/`; delete it.
- **`$0.00` all the time** — your provider reports no prices; pulsebar falls back to a token×price
  estimate and shows `$0.00` when the model has no price table (e.g. many local providers).
- **Diff segment missing** — it appears only when the working tree is dirty, and only inside a git
  repository.
- **Speed stats do not open on click** — the click needs mouse support in your terminal; type
  `/pulsebar` (speed) or `/tokens` (usage) instead. On a host without the dialog API the same
  numbers arrive as a toast.

## License

[MIT](https://github.com/pavelmiskevich/opencode-pulsebar/blob/v0.2.0/LICENSE) © Pavel Miskevich
