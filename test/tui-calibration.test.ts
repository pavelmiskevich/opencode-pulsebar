import { strict as assert } from "node:assert"
import { test } from "node:test"
import { mount } from "./tui-host.ts"

test("a step without usage cannot lend its text to the next step", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(100, 250, "1")
  bar.assistant("1", "a", "default", 0)
  bar.stream(40, 250, "2")
  bar.assistant("2", "a", "default", 10)
  t.mock.timers.tick(250)
  assert.equal(bar.ratio(), 4)
})

test("live samples follow the current model and variant even before usage arrives", (t) => {
  const bar = mount(t)
  bar.start()
  bar.stream(100, 250, "1")
  bar.assistant("1", "a", "default", 10)
  for (const [id, model, variant, expected] of [
    ["2", "b", "default", 4],
    ["3", "a", "high", 4],
    ["4", "a", "default", 6.4],
  ] as const) {
    bar.assistant(id, model, variant)
    bar.stream(20, 250, id)
    assert.equal(bar.ratio(), expected)
  }
})
