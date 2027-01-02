import { strict as assert } from "node:assert"
import { test, type TestContext } from "node:test"
import { dayKey, LEDGER_INITIAL } from "../src/lib/usage.ts"
import { mount, storageBackend } from "./tui-host.ts"

// Date is mocked, so Date.now() inside the test is the fake clock's time.
const today = (_t: TestContext) => dayKey(Date.now())
const DAY_MS = 86_400_000
/** One finished step rich enough to tell the dialog rows apart. */
const turn = { input: 100, cacheRead: 1000, cost: 0.5 }

const partial = { input: 10, output: 4, reasoning: 2 }
function step(id: string, completed: number | null = Date.now(), cost = 0, model = "m") {
  return { id, type: "assistant", model: { providerID: "p", id: model }, time: { completed }, tokens: partial, cost }
}

test("missing cache on messages and session preserves the dialog, ledger and failure budget", (t) => {
  const bar = mount(t, { storage: storageBackend(), sessionTokens: partial })
  bar.start()
  bar.setMessages([step("1"), step("2", Date.now(), 0.5)])
  assert.equal(bar.ledger()?.days[today(t)]?.output, 8)
  bar.setStatus("idle")
  const text = bar.usage()!.message
  assert.match(text, /^request\s+in 20\s+out 8\s+reas 4\s+cache 0\s+\$0\.50/m)
  assert.match(text, /^session\s+in 10\s+out 4\s+reas 2\s+cache 0\s+\$1\.25/m)
  assert.match(text, /^today\s+32 tok\s+\$0\.50/m)
  assert.deepEqual(bar.errors, [])
  bar.fail(["branch", "cost"])
  assert.equal(bar.released(), 0)
})

test("null completion time is skipped even when surrounded by completed steps", (t) => {
  const bar = mount(t, { storage: storageBackend() })
  bar.start()
  const steps = [step("1"), step("2", null, 5), step("3")]
  bar.setMessages(steps.map((item) => ({ ...item, tokens: { ...partial, cache: { read: 0, write: 0 } } })))
  bar.setStatus("idle")
  assert.equal(bar.ledger()?.days[today(t)]?.output, 8)
  assert.equal(bar.ledger()?.days[today(t)]?.cost, 0)
  assert.equal(bar.ledger()?.seen.a?.id, "3")
})

test("the request and ledger use each step's own model price unless a cost is reported", (t) => {
  const models = ["m", "other"].map((id, i) => ({
    id, providerID: "p", cost: [{ input: 0, output: (i + 1) * 100_000, cache: { read: 0, write: 0 } }],
  }))
  const bar = mount(t, { storage: storageBackend(), sessionTokens: partial, sessionCost: 0, models })
  bar.setMessages([step("1")])
  assert.equal(bar.usage()!.message.match(/\$0\.60/g)?.length, 5)
  bar.setMessages([step("1"), step("2", Date.now(), 0, "other"), step("3", Date.now(), 0.25)])
  const text = bar.usage()!.message
  assert.match(text, /^request.*\$2\.05$/m)
  assert.match(text, /^today.*\$2\.05$/m)
  assert.equal(bar.writes(), 2)
})

test("an asynchronous write rejection counts once and leaves a later retry possible", async (t) => {
  let reject = true
  const bar = mount(t, { storage: storageBackend(), beforeWrite: async () => {
    if (reject) throw new Error("write rejected")
  } })
  bar.start()
  bar.finish(20, turn)
  await bar.settle()
  assert.equal(bar.writes(), 1)
  assert.match(bar.errors[0]!, /segment "usage" failed: write rejected/)
  reject = false
  bar.spin()
  await bar.settle()
  assert.equal(bar.ledger()?.days[today(t)]?.output, 20)
  bar.fail(["branch"])
  assert.equal(bar.released(), 0)
})

for (const stop of ["retire", "shutdown"]) {
  test(`${stop} prevents new writes and silences late storage failures`, async (t) => {
    const pending = Promise.withResolvers<void>()
    const bar = mount(t, { storage: storageBackend(), keepMounted: true, beforeWrite: () => pending.promise })
    bar.finish(10, turn)
    if (stop === "retire") bar.retire()
    else bar.fail(["branch", "cost", "theme"])
    assert.equal(bar.released(), 1)
    const errors = [...bar.errors]
    bar.start()
    bar.finish(5, turn)
    pending.reject(new Error("obsolete write"))
    await bar.settle()
    assert.equal(bar.writes(), 1)
    assert.deepEqual(bar.errors, errors)
  })
}

test("a delayed storage draft is left untouched after retirement", async (t) => {
  const pending = Promise.withResolvers<void>()
  const bar = mount(t, { storage: storageBackend(), beforeWrite: () => pending.promise })
  bar.finish(20, turn)
  bar.retire()
  pending.resolve()
  await bar.settle()
  assert.deepEqual(bar.ledger()?.days, {})
})

test("the host can mutate its initial draft without changing the module default", (t) => {
  const bar = mount(t, { storage: storageBackend(), useInitialDraft: true })
  bar.finish(20, turn)
  assert.equal(bar.ledger()?.days[today(t)]?.output, 20)
  assert.deepEqual(LEDGER_INITIAL, { version: 1, days: {}, seen: {} })
})

test("settle records completed steps into today's bucket", (t) => {
  const bar = mount(t, { storage: storageBackend() })
  bar.start()
  bar.stream(100, 250)
  bar.finish(20, turn)
  const ledger = bar.ledger()!
  assert.equal(ledger.days[today(t)]?.output, 20)
  assert.equal(ledger.days[today(t)]?.input, 100)
  assert.equal(ledger.days[today(t)]?.cacheRead, 1000)
  assert.equal(ledger.days[today(t)]?.cost, 0.5)
  assert.equal(ledger.seen.a?.id, "1")
})

test("one settle writes the ledger once, later settles do not write", (t) => {
  const bar = mount(t, { storage: storageBackend() })
  bar.start()
  bar.stream(100, 250)
  bar.finish(20, turn)
  // The busy→idle settle and the completion edge both fold the same step;
  // the watermark plus the no-op fast path must leave exactly one write.
  assert.equal(bar.writes(), 1)
  const recorded = structuredClone(bar.ledger()!.days)
  bar.spin()
  t.mock.timers.tick(3_000)
  assert.equal(bar.writes(), 1)
  assert.deepEqual(bar.ledger()!.days, recorded)
})

test("aborted step without completed time is not recorded", (t) => {
  const bar = mount(t, { storage: storageBackend() })
  bar.start()
  bar.stream(100, 250)
  bar.finishAborted()
  assert.deepEqual(bar.ledger()!.days, {})
  assert.equal(bar.ledger()!.seen.a, undefined)
  assert.equal(bar.writes(), 0)
})

test("a step that completes while idle still reaches the ledger", (t) => {
  // The bar mounted idle and never saw a busy→idle edge: only the
  // completion edge can fold this step in.
  const bar = mount(t, { storage: storageBackend() })
  bar.finish(20, turn)
  const ledger = bar.ledger()!
  assert.equal(ledger.days[today(t)]?.output, 20)
  assert.equal(ledger.seen.a?.id, "1")
})

test("panel renders and /tokens works without storage", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(100, 250)
  bar.finish(20, turn)
  const dialog = bar.usage()
  assert.equal(dialog?.title, "Token usage")
  assert.match(dialog!.message, /^today\s+0 tok\s+\$0\.00$/m)
  assert.deepEqual(bar.errors, []) // a host without storage is not a failure
})

test("a storage API that throws costs one counted failure, not the panel", (t) => {
  const bar = mount(t, { failStorage: true })
  bar.start()
  bar.stream(100, 250)
  bar.finish(20, turn)
  assert.equal(bar.errors.length, 1)
  assert.match(bar.errors[0]!, /segment "usage" failed: storage unavailable/)
  assert.equal(bar.usage()?.title, "Token usage") // zero-shaped rows
  assert.equal(bar.released(), 0) // far from the shutdown limit
})

test("tokens slash command opens the usage dialog", (t) => {
  const bar = mount(t, { storage: storageBackend() })
  bar.start()
  bar.stream(100, 250)
  bar.finish(20, turn)
  const dialog = bar.usage()
  assert.equal(dialog?.title, "Token usage")
  assert.match(dialog!.message, /^request\s+in 100\s+out 20/)
  assert.match(dialog!.message, /^today\s+1\.1K tok\s+\$0\.50$/m)
})

test("a stale shared ledger is pruned before the new step lands", (t) => {
  const backend = storageBackend()
  const bar = mount(t, { storage: backend })
  // Seed after mount so the mocked clock defines "stale".
  const stale = Date.now() - 95 * DAY_MS
  backend.entries.get("usage")!.value = {
    version: 1,
    days: { [dayKey(stale)]: { input: 9, output: 9, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 9 } },
    seen: { a: { id: "0", at: stale } },
  }
  bar.start()
  bar.stream(100, 250)
  bar.finish(20, turn)
  const ledger = bar.ledger()!
  assert.equal(ledger.days[dayKey(stale)], undefined) // out of retention
  assert.equal(ledger.days[today(t)]?.output, 20)
  assert.equal(ledger.seen.a?.id, "1") // the stale watermark is replaced
})

test("two bars on shared storage count a step once", async (t) => {
  const backend = storageBackend()
  await t.test("the first bar records", async (sub) => {
    const bar = mount(sub, { storage: backend })
    bar.start()
    bar.stream(100, 250)
    bar.finish(20, turn)
    assert.equal(backend.writes, 1)
  })
  await t.test("the second bar sees the watermark", async (sub) => {
    // Message ids restart at "1" per mount, so this is the same watermark
    // the first bar wrote: the fast path must skip the storage entirely.
    const bar = mount(sub, { storage: backend })
    bar.start()
    bar.stream(100, 250)
    bar.finish(20, turn)
    assert.equal(backend.writes, 1)
    assert.equal(bar.ledger()!.days[dayKey(Date.now())]?.output, 20)
  })
})

test("a host without dialogs gets the numbers as a toast", (t) => {
  const bar = mount(t, { noDialog: true })
  bar.start()
  bar.stream(100, 250)
  bar.finish(20, turn)
  bar.usage()
  assert.equal(bar.toasts.length, 1)
  assert.match(bar.toasts[0]!, /^request\s+in 100\s+out 20/)
  bar.stats()
  assert.equal(bar.toasts.length, 2) // the speed dialog degrades the same way
  assert.equal(bar.lastDialog(), undefined)
})

test("a dialog that throws synchronously falls back to a toast", (t) => {
  const bar = mount(t, { dialogThrows: true })
  bar.start()
  bar.stream(100, 250)
  bar.finish(20, turn)
  bar.usage()
  assert.equal(bar.toasts.length, 1)
  assert.match(bar.toasts[0]!, /today/)
})

test("a dialog whose promise rejects falls back to a toast", async (t) => {
  const bar = mount(t, { dialogRejects: true })
  bar.start()
  bar.stream(100, 250)
  bar.finish(20, turn)
  bar.usage()
  await bar.settle() // the rejection lands asynchronously
  assert.equal(bar.toasts.length, 1)
  assert.equal(bar.lastDialog(), undefined)
})

test("clicking the ⚡ segment opens the speed dialog", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(100, 250)
  bar.finish(10)
  bar.click(0)
  assert.equal(bar.lastDialog()?.title, "Token speed")
})

test("clicking the token count opens the usage dialog", (t) => {
  const bar = mount(t, { storage: storageBackend() })
  bar.start()
  bar.stream(100, 250)
  bar.finish(20, turn)
  bar.click(1)
  assert.equal(bar.lastDialog()?.title, "Token usage")
  assert.match(bar.lastDialog()!.message, /^today\s+1\.1K tok/m)
})
