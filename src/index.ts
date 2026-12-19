/**
 * Root entry of the plugin package.
 *
 * The host validates a plugin package by its root export (`"."` in
 * package.json): without it the registration is recognized but never
 * initialized, and `./tui` — the status line itself — silently never loads
 * (issue #25). The bar lives only in `src/tui.tsx`; this module is an
 * intentional no-op and must stay free of UI imports so it stays loadable in
 * any host context (TUI, server, CLI).
 */
export default function pulsebar(): Record<string, never> {
  return {}
}
