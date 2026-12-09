# Contributing

Thanks for taking the look. Small, focused PRs are ideal.

## Ground rules

- The plugin targets **OpenCode ≥ 2.4** (TUI plugin API v2 from `@opencode/plugin/tui`).
- Keep the heavy logic in `src/lib/*` as **pure functions** — anything that can be unit-tested
  should live there, not inside the Solid component.
- The bar is **one line that always fits**. Any new segment must register with the layout planner
  (`src/lib/plan.ts`), declare its priority, and come with planner tests.
- **Never spawn processes** (git, shells) to gather data — use host APIs (`vcs.*`, session data).
- Colors come from **theme tokens** with fallbacks; no hardcoded hex.
- Numbers must be **jitter-free**: fixed-width fields, one formatter per segment used for both
  planning and rendering.

## Workflow

```sh
npm ci
npm run typecheck
npm test
```

Branch from `main` as `feat/<slug>` or `fix/<slug>`, keep tests passing on Node 22 and 24 (CI
runs both), and describe user-visible changes in `CHANGELOG.md` under *Unreleased*.

Docs ship in English and Russian: when a user-visible change touches `README.md`,
`docs/MANUAL.md` or `CHANGELOG.md`, update the English text (the single source of truth) and keep
the Russian mirrors — `README.ru.md`, `docs/MANUAL.ru.md` — in step with it. The changelog itself is
kept English-only on purpose: translated changelogs drift, and both READMEs link it directly.

## Testing a change in a live TUI

Point a scratch config at the working tree instead of publishing:

```jsonc
// ~/.config/opencode/cli.json
{ "plugins": ["file:///ABSOLUTE/PATH/TO/opencode-pulsebar"] }
```

Restart the TUI (plugin lists load at startup).

## Ideas worth taking

Check the open issues — several are scoped and labelled. If you want a different approach, open a
proposal issue first.

## Issue labels

Every issue carries a colorful set, one from each family:

- `type:` ✨ feature · 🐛 bug · 📚 docs · 🔒 security · 🔧 chore · 🗺️ epic
- `priority:` low · medium · 🔥 high
- `size:` S (≤ a few hours) · M (a focused day or two) · L (multi-step)
- `area:` speed · ui · resilience · packaging · docs

Maintainers add `size:` and `area:` at triage; reporters only need `type:` and `priority:`.

