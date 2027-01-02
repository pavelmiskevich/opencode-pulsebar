import { strict as assert } from "node:assert"
import { test } from "node:test"
import { mount } from "./tui-host.ts"

test("retry is local to the visible session and expires on navigation", (t) => {
  const bar = mount(t)
  bar.start()
  bar.statusEvent("a", "retry")
  assert.equal(bar.plannedStatus(), "retry")
  bar.switchTo("b")
  assert.equal(bar.plannedStatus(), "busy")
  bar.statusEvent("a", "retry")
  assert.equal(bar.plannedStatus(), "busy")
  bar.statusEvent("b", "retry")
  assert.equal(bar.plannedStatus(), "retry")
  bar.statusEvent("a", "idle")
  assert.equal(bar.plannedStatus(), "retry")
  bar.statusEvent("b", "busy")
  assert.equal(bar.plannedStatus(), "busy")
  bar.switchTo("a")
  assert.equal(bar.plannedStatus(), "busy")
})
