import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { test, type TestContext } from "node:test"
import { compileFunction } from "node:vm"
import ts from "typescript"

// Node's default Solid export skips effects. Run the actual plugin with the
// client runtime, mounting components but leaving terminal elements undrawn.
const entry = new URL("../src/tui.tsx", import.meta.url)
const load = createRequire(entry)
const solid: typeof import("solid-js") = load("solid-js/dist/solid.cjs")
const { outputText } = ts.transpileModule(readFileSync(entry, "utf8"), {
  fileName: "tui.tsx",
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
})
const init = compileFunction(outputText, ["require", "exports"])

function mount(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 10_000 })
  const [sessionID, switchTo] = solid.createSignal("a")
  const [status, setStatus] = solid.createSignal("idle")
  const [messages, setMessages] = solid.createSignal<unknown[]>([])
  let delta: (event: { data: { sessionID: string; delta: string } }) => void
  let openStats: (() => void) | undefined
  let dialog = ""
  const ctx = {
    ui: {
      router: { current: () => ({ type: "session", sessionID: sessionID() }) },
      slot: ({ render }: { render: () => void }) =>
        solid.createRoot((dispose) => {
          render()
          return dispose
        }),
      dialog: {
        alert: async ({ message }: { message: string }) => {
          dialog = message
        },
      },
    },
    keymap: {
      layer: (layer: () => { mode?: string; commands: { slash: { name: string }; run: () => void }[] }) => {
        const { mode, commands } = layer()
        // The prompt cannot discover commands restricted to the default base mode.
        if (mode === "global") openStats = commands.find((cmd) => cmd.slash.name === "pulsebar")?.run
      },
    },
    location: {},
    data: {
      session: { status, get: () => ({ time: { created: 0 } }), cost: () => 0, message: { list: messages } },
      location: { model: { list: () => [] }, vcs: { info: () => undefined } },
      on: (name: string, handler: typeof delta) => {
        if (name === "session.text.delta") delta = handler
        return () => {}
      },
    },
  }
  const jsx = (tag: unknown, props: unknown) => {
    if (typeof tag === "function" && tag !== solid.Show) return tag(props)
  }
  const imports: Record<string, unknown> = {
    "solid-js": solid,
    "@opencode/plugin/tui": { Plugin: { define: (plugin: unknown) => plugin } },
    "@opentui/solid": { useTerminalDimensions: () => () => ({ width: 100 }) },
    "@opentui/solid/jsx-runtime": { jsx, jsxs: jsx },
  }
  const plugin = {} as { default: { setup(context: typeof ctx): () => void } }
  init((name: string) => imports[name] ?? load(name), plugin)
  t.after(plugin.default.setup(ctx))

  let step = 0
  return {
    switchTo,
    start() {
      setMessages([{ type: "user" }])
      setStatus("running")
    },
    stream(chars: number, ms: number) {
      delta({ data: { sessionID: sessionID(), delta: "x".repeat(chars) } })
      t.mock.timers.tick(ms)
    },
    finish(output: number) {
      setMessages([
        { type: "user" },
        {
          type: "assistant",
          id: String(++step),
          model: { providerID: "p", id: "m" },
          time: { completed: Date.now() },
          tokens: { input: 0, output, reasoning: 0, cache: { read: 0, write: 0 } },
        },
      ])
      setStatus("idle")
    },
    stats() {
      assert.ok(openStats, "/pulsebar must be reachable from the prompt")
      dialog = ""
      openStats()
      return dialog
    },
  }
}

test("two turns settle immediately, then fade without losing session history", (t) => {
  const bar = mount(t)
  for (let turn = 1; turn <= 2; turn++) {
    bar.start()
    for (let i = 0; i < 4; i++) bar.stream(100, 250)
    bar.finish(100)
    const stats = bar.stats()
    assert.match(stats, /^now\s+✓\s*100 t\/s/)
    assert.match(stats, new RegExp(`turns +${turn} of`))
  }
  t.mock.timers.tick(29_999)
  assert.match(bar.stats(), /^now\s+✓\s*100 t\/s/)
  t.mock.timers.tick(1)
  assert.match(bar.stats(), /^now\s+✓\s*50 t\/s/)
  assert.match(bar.stats(), /turns +2 of/)
  bar.switchTo("b")
  assert.equal(bar.stats(), "No finished turns measured yet.")
})

test("a turn shorter than the first tick uses reported output and actual elapsed time", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(20, 100)
  bar.finish(10)
  assert.match(bar.stats(), /^now\s+✓\s*100 t\/s/)
})

test("switching between running sessions discards the old sample and starts measuring immediately", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(200, 100)
  bar.switchTo("b")
  bar.stream(40, 100)
  bar.finish(10)
  assert.match(bar.stats(), /^now\s+✓\s*100 t\/s/)
  assert.match(bar.stats(), /turns +1 of/)
})
