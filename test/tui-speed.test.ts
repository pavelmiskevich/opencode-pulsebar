import { strict as assert } from "node:assert"
import { test } from "node:test"
import { mount } from "./tui-host.ts"

function assistant(id: string, output: number) {
  return {
    type: "assistant", id, model: { providerID: "p", id: "m" },
    tokens: { input: 0, output, reasoning: 0, cache: { read: 0, write: 0 } },
  }
}

test("joining a running session counts growth on existing and new steps", (t) => {
  const bar = mount(t)
  bar.start()
  const previous = [{ type: "user" }, assistant("1", 2_000)]
  bar.setMessages([...previous, assistant("2", 100)])
  bar.switchTo("b")
  for (const id of ["2", "2", "3", "3"]) bar.stream(8, 250, id)
  bar.setMessages([...previous, assistant("2", 120), assistant("3", 30)])
  bar.setStatus("idle")
  assert.match(bar.stats(), /^now\s+✓\s*50 t\/s/)
  assert.match(bar.stats(), /avg\s+50 t\/s/)
})

for (const type of ["compaction", "synthetic"]) {
  test(`a ${type} turn excludes the preceding answer`, (t) => {
    const bar = mount(t)
    const history = [{ type: "user" }, assistant("1", 2_000), { type }]
    bar.setMessages(history)
    bar.setStatus("running")
    bar.stream(20, 250, "2")
    bar.stream(20, 250, "2")
    bar.setMessages([...history, assistant("2", 50)])
    bar.setStatus("idle")
    assert.match(bar.stats(), /^now\s+✓\s*100 t\/s/)
  })
}

test("partial lists fall back to all measured text even when a subtotal is positive", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(40, 250, "1")
  bar.stream(40, 250, "2")
  bar.setMessages([assistant("2", 7)])
  bar.setStatus("idle")
  assert.match(bar.stats(), /^now\s+✓\s*40 t\/s/)
})

test("history loaded after the measurement starts does not inflate the turn", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(40, 250, "2")
  bar.setMessages([assistant("1", 2_000), assistant("2", 7)])
  bar.setStatus("idle")
  assert.match(bar.stats(), /^now\s+✓\s*28 t\/s/)
})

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
