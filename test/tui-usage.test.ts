import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { test, type TestContext } from "node:test"
import { compileFunction } from "node:vm"
import ts from "typescript"
import { dayKey, type Ledger } from "../src/lib/usage.ts"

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

type Dialog = { title: string; message: string }

function mount(t: TestContext, options: { noStorage?: boolean } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 10_000 })
  const [sessionID, switchTo] = solid.createSignal("a")
  const [status, setStatus] = solid.createSignal("idle")
  const [messages, setMessages] = solid.createSignal<unknown[]>([])
  const ledger: Ledger = { version: 1, days: {}, seen: {} }
  let delta: (event: { data: { sessionID: string; delta: string } }) => void
  let openUsage: (() => void) | undefined
  let dialog: Dialog | undefined
  const storage = {
    store: (_key: string, _opts: { initial: Ledger }): readonly [Ledger, (m: (draft: Ledger) => void) => Promise<void>] => [
      ledger,
      async (mutate: (draft: Ledger) => void) => {
        mutate(ledger)
      },
    ],
  }
  const ctx = {
    ui: {
      router: { current: () => ({ type: "session", sessionID: sessionID() }) },
      slot: ({ render }: { render: () => void }) =>
        solid.createRoot((dispose) => {
          render()
          return dispose
        }),
      dialog: {
        alert: async ({ title, message }: Dialog) => {
          dialog = { title, message }
        },
      },
    },
    keymap: {
      layer: (layer: () => { mode?: string; commands: { slash: { name: string }; run: () => void }[] }) => {
        const { mode, commands } = layer()
        // The prompt cannot discover commands restricted to the default base mode.
        if (mode === "global") openUsage = commands.find((cmd) => cmd.slash.name === "tokens")?.run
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
    ...(options.noStorage ? {} : { storage }),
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

  return {
    ledger,
    switchTo,
    start() {
      setMessages([{ type: "user" }])
      setStatus("running")
    },
    stream(chars: number, ms: number) {
      delta({ data: { sessionID: sessionID(), delta: "x".repeat(chars) } })
      t.mock.timers.tick(ms)
    },
    /** Close the turn with one completed assistant step (cost 0.50). */
    finish() {
      setMessages([
        { type: "user" },
        {
          type: "assistant",
          id: "m1",
          model: { providerID: "p", id: "m" },
          time: { completed: Date.now() },
          cost: 0.5,
          tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 1000, write: 0 } },
        },
      ])
      setStatus("idle")
    },
    /** An assistant step aborted without a completion time. */
    finishAborted() {
      setMessages([
        { type: "user" },
        {
          type: "assistant",
          id: "m1",
          model: { providerID: "p", id: "m" },
          time: {},
          cost: 0.5,
          tokens: { input: 100, output: 20, reasoning: 0, cache: { read: 1000, write: 0 } },
        },
      ])
      setStatus("idle")
    },
    /** busy→idle over the messages as they are: a settle with nothing new. */
    spin() {
      setStatus("running")
      setStatus("idle")
    },
    usage(): Dialog | undefined {
      assert.ok(openUsage, "/tokens must be reachable from the prompt")
      dialog = undefined
      openUsage()
      return dialog
    },
  }
}

// Date is mocked, so Date.now() inside the test is the fake clock's time.
const today = (_t: TestContext) => dayKey(Date.now())

test("settle records completed steps into today's bucket", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(100, 250)
  bar.finish()
  const bucket = bar.ledger.days[today(t)]
  assert.equal(bucket?.output, 20)
  assert.equal(bucket?.input, 100)
  assert.equal(bucket?.cacheRead, 1000)
  assert.equal(bucket?.cost, 0.5)
  assert.equal(bar.ledger.seen.a, "m1")
})

test("settle records once, second settle adds nothing", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(100, 250)
  bar.finish()
  const recorded = structuredClone(bar.ledger.days)
  bar.spin()
  assert.deepEqual(bar.ledger.days, recorded)
  assert.equal(bar.ledger.seen.a, "m1")
})

test("aborted step without completed time is not recorded", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(100, 250)
  bar.finishAborted()
  assert.deepEqual(bar.ledger.days, {})
  assert.equal(bar.ledger.seen.a, undefined)
})

test("panel renders and /tokens works without storage", (t) => {
  const bar = mount(t, { noStorage: true })
  bar.start()
  bar.stream(100, 250)
  bar.finish()
  const dialog = bar.usage()
  assert.equal(dialog?.title, "Token usage")
  assert.match(dialog!.message, /^today\s+0 tok\s+\$0\.00$/m)
})

test("tokens slash command opens the usage dialog", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(100, 250)
  bar.finish()
  const dialog = bar.usage()
  assert.equal(dialog?.title, "Token usage")
  assert.match(dialog!.message, /^request\s+in 100\s+out 20/)
  assert.match(dialog!.message, /^today\s+1\.1K tok\s+\$0\.50$/m)
})
