import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import type { TestContext } from "node:test"
import { compileFunction } from "node:vm"
import ts from "typescript"
import type { PlanInput } from "../src/lib/plan.ts"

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

export function mount(t: TestContext, ...initialFailures: string[]) {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 10_000 })
  const cleared = t.mock.method(globalThis, "clearInterval")
  const errors: string[] = []
  // Only the bar's own log lines count: Node can route its own warnings
  // (MockTimers is still experimental on Node 22) through the same console call.
  t.mock.method(console, "error", (message: unknown) => {
    const line = String(message)
    if (line.startsWith("[pulsebar]")) errors.push(line)
  })
  const [failures, fail] = solid.createSignal(initialFailures)
  const reads = new Map<string, number>()
  const read = <T>(name: string, get: () => T) => {
    const broken = solid.createMemo(() => failures().includes(name))
    return () => {
      reads.set(name, (reads.get(name) ?? 0) + 1)
      if (broken()) throw new Error(`${name} unavailable`)
      return get()
    }
  }
  let released = 0
  let reportStatus: (event: { data: { sessionID: string; status: { type: string } } }) => void
  let plannedStatus: PlanInput["status"]
  let line = ""
  const [sessionID, switchTo] = solid.createSignal("a")
  const [status, setStatus] = solid.createSignal("idle")
  const [messages, setMessages] = solid.createSignal<unknown[]>([])
  let delta: (event: { data: { sessionID: string; assistantMessageID: string; delta: string } }) => void
  let openStats: (() => void) | undefined
  let dialog = ""
  const theme = read("theme", () => ({}))
  const [dirPath, setDirPath] = solid.createSignal("/project" as string | undefined)
  const directory = read("folder", () => dirPath())
  const location = read("location", () => ({
    get directory() {
      return directory()
    },
  }))
  const [files, setFiles] = solid.createSignal<{ additions: number; deletions: number }[]>([])
  const diff = read("diff", () => ({ data: files() }))
  // `holdVcs()` makes the next status request wait for the test, so a response
  // can arrive after the directory changed or the panel stopped.
  let hold = false
  let pending: { answer: unknown; resolve: (value: unknown) => void; reject: (error: unknown) => void } | undefined
  // Eager JSX keeps `line` at the first render, so the bar's current segments are
  // watched where the recomputing plan memo reports them.
  let diffText = ""
  const ctx = {
    ui: {
      router: { current: read("route", () => ({ type: "session", sessionID: sessionID() })) },
      slot: ({ render }: { render: () => string }) =>
        solid.createRoot((dispose) => {
          line = render()
          return () => {
            released++
            dispose()
          }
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
    get theme() {
      return theme()
    },
    get location() {
      return location()
    },
    client: {
      vcs: {
        status: async () => {
          const answer = diff()
          if (!hold) return answer
          hold = false
          return new Promise((resolve, reject) => {
            pending = { answer, resolve, reject }
          })
        },
      },
    },
    data: {
      session: {
        status: read("status", status),
        get: read("session", () => ({ time: { created: 0 } })),
        cost: read("cost", () => 1.25),
        message: { list: read("messages", messages) },
      },
      location: {
        model: { list: read("model", () => []) },
        vcs: { info: read("branch", () => ({ branch: { current: "main" } })) },
      },
      on: (name: string, handler: typeof delta & typeof reportStatus) => {
        if (initialFailures.includes(name)) throw new Error(`${name} unavailable`)
        if (name === "session.text.delta") delta = handler
        if (name === "session.status") reportStatus = handler
        return () => {}
      },
    },
  }
  // TypeScript emits eager JSX, so this captures the initial line only.
  const jsx = (tag: unknown, props: { when?: unknown; children?: unknown }) => {
    if (tag === solid.Show && !props.when) return ""
    if (typeof tag === "function" && tag !== solid.Show) return tag(props)
    return [props.children].flat().join("")
  }
  const speed = load("./lib/rate.ts") as typeof import("../src/lib/rate.ts")
  let ratio = 0
  const planner = load("./lib/plan.ts") as typeof import("../src/lib/plan.ts")
  const imports: Record<string, unknown> = {
    "solid-js": solid,
    "./lib/rate.ts": {
      ...speed,
      sampleRate: (chars: number, seconds: number, coefficient: number) => {
        ratio = coefficient
        return speed.sampleRate(chars, seconds, coefficient)
      },
    },
    "@opencode/plugin/tui": { Plugin: { define: (plugin: unknown) => plugin } },
    "@opentui/solid": { useTerminalDimensions: () => () => ({ width: 100 }) },
    "@opentui/solid/jsx-runtime": { jsx, jsxs: jsx },
    "./lib/plan.ts": {
      ...planner,
      planSegments: (input: PlanInput) => {
        diffText = input.diffText
        plannedStatus = input.status
        return planner.planSegments(input)
      },
    },
  }
  const plugin = {} as { default: { setup(context: typeof ctx): () => void } }
  init((name: string) => imports[name] ?? load(name), plugin)
  t.after(plugin.default.setup(ctx))

  let step = 0
  return {
    line,
    reads,
    errors,
    fail,
    released: () => released,
    plannedStatus: () => plannedStatus,
    statusEvent(sessionID: string, type: string) {
      reportStatus({ data: { sessionID, status: { type } } })
    },
    cleared: () => cleared.mock.callCount(),
    switchTo,
    setMessages,
    setStatus,
    /** The uncommitted-changes text the bar is planning with right now. */
    diffText: () => diffText,
    /** What the host's `vcs.status` answers for the current directory. */
    changes(add: number, del: number) {
      setFiles(add + del > 0 ? [{ additions: add, deletions: del }] : [])
    },
    /** Let another repository's path arrive while a request is still running. */
    moveTo(directory: string) {
      setDirPath(directory)
    },
    noRepo() {
      setDirPath(undefined)
    },
    /** The next `vcs.status` waits until `resolveVcs`/`rejectVcs`. */
    holdVcs() {
      hold = true
    },
    resolveVcs() {
      const request = pending
      pending = undefined
      request?.resolve(request.answer)
    },
    rejectVcs() {
      const request = pending
      pending = undefined
      request?.reject(new Error("diff unavailable"))
    },
    /** Every queued microtask and mocked timer callback has landed. */
    async settle() {
      await new Promise<void>((done) => {
        setImmediate(done)
      })
    },
    start() {
      setMessages([{ type: "user" }])
      setStatus("running")
    },
    ratio: () => ratio,
    assistant(id: string, model: string, variant: string, output?: number) {
      setMessages([{
        type: "assistant", id, model: { providerID: "p", id: model, variant },
        time: { completed: output === undefined ? undefined : Date.now() },
        tokens: { input: 0, output: output ?? 0, reasoning: 0, cache: { read: 0, write: 0 } },
      }])
    },
    stream(chars: number, ms: number, assistantMessageID = String(step + 1)) {
      delta({ data: { sessionID: sessionID(), assistantMessageID, delta: "x".repeat(chars) } })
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
