import { strict as assert } from "node:assert"
import { test } from "node:test"
import { mount } from "./tui-host.ts"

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
