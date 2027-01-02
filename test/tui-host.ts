import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import type { TestContext } from "node:test"
import { compileFunction } from "node:vm"
import ts from "typescript"
import type { PlanInput } from "../src/lib/plan.ts"
import type { Ledger } from "../src/lib/usage.ts"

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

/** A live store per key; pass one backend to several mounts to share state. */
export type StorageBackend = {
  entries: Map<string, { value: unknown }>
  /** How often any mount ran a mutation against a stored value. */
  writes: number
}

export function storageBackend(): StorageBackend {
  return { entries: new Map(), writes: 0 }
}

/** Host surface toggles; plain strings stay shorthand for failing sources. */
export type MountOptions = {
  /** Host plugin storage backed by this in-memory store. */
  storage?: StorageBackend
  beforeWrite?: () => Promise<void>
  useInitialDraft?: boolean
  keepMounted?: boolean
  sessionTokens?: unknown
  sessionCost?: number
  models?: unknown[]
  /** A storage API whose `store` call throws on the spot. */
  failStorage?: boolean
  /** No dialog API on the host at all: openers must fall back to toasts. */
  noDialog?: boolean
  /** `dialog.alert` throws synchronously. */
  dialogThrows?: boolean
  /** `dialog.alert` returns a rejected promise. */
  dialogRejects?: boolean
}

const LEDGER_KEY = "usage"

export function mount(t: TestContext, ...args: Array<string | MountOptions>) {
  const options: MountOptions = args.find((a): a is MountOptions => typeof a !== "string") ?? {}
  const initialFailures = args.filter((a): a is string => typeof a === "string")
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
  let openUsage: (() => void) | undefined
  let dialog: { title: string; message: string } | undefined
  // Accessor keeps the declared type: after `dialog = undefined` the local
  // control flow would narrow the variable itself away from the openers.
  const currentDialog = () => dialog
  const toasts: string[] = []
  // The alert is not async on purpose: only then a throwing host shows the
  // plugin's synchronous fallback path, while a rejecting one tests the other.
  const dialogApi = options.noDialog
    ? undefined
    : {
        alert: ({ title, message }: { title: string; message: string }): Promise<void> => {
          if (options.dialogThrows) throw new Error("dialog unavailable")
          return (async () => {
            if (options.dialogRejects) throw new Error("dialog rejected")
            dialog = { title, message }
          })()
        },
      }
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
  // The host's plugin storage: content is replaced in place, so one object
  // per key stays shared by every mount that was handed the same backend.
  let storage:
    | { store: (key: string, opts: { initial: object }) => readonly [unknown, (mutate: (draft: never) => void) => Promise<void>] }
    | undefined
  if (options.failStorage) {
    storage = {
      store(): never {
        throw new Error("storage unavailable")
      },
    }
  } else if (options.storage) {
    const backend = options.storage
    storage = {
      store(key, opts) {
        if (key.includes("/")) throw new Error("Invalid storage segment")
        // A host may use the supplied initial value as the mutable draft.
        const entry = backend.entries.get(key) ?? { value: options.useInitialDraft ? opts.initial : structuredClone(opts.initial) }
        backend.entries.set(key, entry)
        return {
          get 0(): unknown {
            return entry.value
          },
          1: async (mutate: (draft: never) => void): Promise<void> => {
            backend.writes++
            if (options.beforeWrite) await options.beforeWrite()
            mutate(entry.value as never)
          },
        } as readonly [unknown, (mutate: (draft: never) => void) => Promise<void>]
      },
    }
  }
  const ctx = {
    ui: {
      router: { current: read("route", () => ({ type: "session", sessionID: sessionID() })) },
      slot: ({ render }: { render: () => string }) =>
        solid.createRoot((dispose) => {
          line = render()
          if (options.keepMounted) t.after(dispose)
          return () => {
            released++
            if (!options.keepMounted) dispose()
          }
        }),
      toast: {
        show: ({ message }: { message: string }) => {
          toasts.push(message)
        },
      },
      ...(dialogApi ? { dialog: dialogApi } : {}),
    },
    keymap: {
      layer: (layer: () => { mode?: string; commands: { slash: { name: string }; run: () => void }[] }) => {
        const { mode, commands } = layer()
        // The prompt cannot discover commands restricted to the default base mode.
        if (mode !== "global") return
        openStats = commands.find((cmd) => cmd.slash.name === "pulsebar")?.run
        openUsage = commands.find((cmd) => cmd.slash.name === "tokens")?.run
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
        get: read("session", () => ({ time: { created: 0 }, tokens: options.sessionTokens })),
        cost: read("cost", () => options.sessionCost ?? 1.25),
        message: { list: read("messages", messages) },
      },
      location: {
        model: { list: read("model", () => options.models ?? []) },
        vcs: { info: read("branch", () => ({ branch: { current: "main" } })) },
      },
      on: (name: string, handler: typeof delta & typeof reportStatus) => {
        if (initialFailures.includes(name)) throw new Error(`${name} unavailable`)
        if (name === "session.text.delta") delta = handler
        if (name === "session.status") reportStatus = handler
        return () => {}
      },
    },
    ...(storage ? { storage } : {}),
  }
  // Click targets in JSX order: 0 is the ⚡ segment, 1 the token count.
  const mouse: Array<() => void> = []
  // TypeScript emits eager JSX, so this captures the initial line only.
  const jsx = (tag: unknown, props: { when?: unknown; children?: unknown; onMouseUp?: () => void }) => {
    if (typeof props.onMouseUp === "function") mouse.push(props.onMouseUp)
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
  const retire = plugin.default.setup(ctx)
  t.after(retire)

  let step = 0
  return {
    retire,
    line,
    reads,
    errors,
    toasts,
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
    /** Close the turn with one completed assistant step; ids restart per mount. */
    finish(output: number, usage: { input?: number; cacheRead?: number; cost?: number } = {}) {
      setMessages([
        { type: "user" },
        {
          type: "assistant",
          id: String(++step),
          model: { providerID: "p", id: "m" },
          time: { completed: Date.now() },
          cost: usage.cost ?? 0,
          tokens: { input: usage.input ?? 0, output, reasoning: 0, cache: { read: usage.cacheRead ?? 0, write: 0 } },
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
          id: String(++step),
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
    /** Fire the n-th captured click target (⚡ is 0, the token count is 1). */
    click(n: number) {
      assert.ok(mouse[n], `click target ${n} must be rendered`)
      mouse[n]!()
    },
    /** The shared day ledger as the storage backends holds it right now. */
    ledger(): Ledger | undefined {
      return options.storage?.entries.get(LEDGER_KEY)?.value as Ledger | undefined
    },
    /** Mutations any mount has run against the shared storage. */
    writes(): number {
      return options.storage?.writes ?? 0
    },
    /** Whatever dialog is open right now (set by `click` and the openers). */
    lastDialog: () => dialog,
    stats(): string {
      assert.ok(openStats, "/pulsebar must be reachable from the prompt")
      dialog = undefined
      openStats()
      // Read through the accessor: the openStats call repopulates `dialog`,
      // but the local control flow above has narrowed it away.
      return currentDialog()?.message ?? ""
    },
    usage(): { title: string; message: string } | undefined {
      assert.ok(openUsage, "/tokens must be reachable from the prompt")
      dialog = undefined
      openUsage()
      return currentDialog()
    },
  }
}
