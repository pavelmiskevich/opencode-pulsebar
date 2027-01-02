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

## Release checks

Before tagging a release, compare the version in `package.json` with both the top-level version
and the root package version in `package-lock.json`. Point both READMEs at the release tag
(`blob/v<version>/`) so installed packages keep their matching docs. Run `npm pack --dry-run --ignore-scripts`
on the release commit. Expect only `src/`, both READMEs, `LICENSE` and `package.json`.

After publishing, open the npm package page and follow the link to the Russian README.
From each README, check the manual, changelog and contribution links outside a local clone.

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

