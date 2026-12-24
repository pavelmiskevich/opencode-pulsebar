/**
 * Root (and server) entry of the plugin package.
 *
 * Pulsebar draws its one line only in the TUI (`./tui`), but the host only
 * instantiates a plugin package that exposes a root export — with just the
 * `"./tui"` subpath the entry is listed and never set up (issue #25). This
 * module deliberately imports nothing, so loading it is safe in every host
 * context, and it registers no hooks: the bar lives entirely in `src/tui.tsx`.
 */
const pulsebar = {
  id: "pulsebar",
  setup() {},
}

export default pulsebar
