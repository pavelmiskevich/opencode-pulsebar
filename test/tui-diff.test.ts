import { strict as assert } from "node:assert"
import { test } from "node:test"
import { mount } from "./tui-host.ts"

test("changing repositories clears the diff immediately and ignores out-of-order answers", async (t) => {
  const bar = mount(t)
  bar.changes(1, 1)
  t.mock.timers.tick(1_000)
  await bar.settle()
  assert.equal(bar.diffText(), "+1 −1")
  bar.holdVcs()
  bar.changes(9, 9)
  t.mock.timers.tick(5_000)
  bar.changes(2, 3)
  bar.moveTo("/other")
  assert.equal(bar.diffText(), "")
  assert.equal(bar.reads.get("diff"), 3)
  await bar.settle()
  assert.equal(bar.diffText(), "+2 −3")
  bar.resolveVcs()
  await bar.settle()
  assert.equal(bar.diffText(), "+2 −3")
  bar.noRepo()
  assert.equal(bar.diffText(), "")
})

test("returning to the same directory ignores a rejection from the first visit", async (t) => {
  const bar = mount(t)
  bar.holdVcs()
  t.mock.timers.tick(1_000)
  bar.moveTo("/other")
  bar.changes(4, 1)
  bar.moveTo("/project")
  await bar.settle()
  bar.rejectVcs()
  await bar.settle()
  assert.equal(bar.diffText(), "+4 −1")
  assert.deepEqual(bar.errors, [])
  bar.fail(["cost", "branch"])
  assert.equal(bar.released(), 0)
})

test("the home screen suspends VCS polling until a session is visible", async (t) => {
  const bar = mount(t)
  bar.switchTo("")
  t.mock.timers.tick(15_000)
  assert.equal(bar.reads.get("diff") ?? 0, 0)
  bar.switchTo("b")
  assert.equal(bar.reads.get("diff"), 1)
  await bar.settle()
})

for (const ms of [100, 750]) {
  test(`a ${ms} ms turn refreshes immediately and restarts the five-second interval`, async (t) => {
    const bar = mount(t)
    t.mock.timers.tick(1_000)
    await bar.settle()
    assert.equal(bar.reads.get("diff"), 1)
    bar.start()
    bar.stream(20, ms)
    bar.finish(5)
    assert.equal(bar.reads.get("diff"), 2)
    await bar.settle()
    t.mock.timers.tick(4_999)
    assert.equal(bar.reads.get("diff"), 2)
    t.mock.timers.tick(1)
    assert.equal(bar.reads.get("diff"), 3)
  })
}

test("multiple turns during one VCS request queue just one follow-up", async (t) => {
  const bar = mount(t)
  bar.holdVcs()
  t.mock.timers.tick(1_000)
  for (let i = 0; i < 2; i++) {
    bar.start()
    bar.stream(20, 100)
    bar.finish(5)
  }
  assert.equal(bar.reads.get("diff"), 1)
  bar.changes(4, 2)
  bar.resolveVcs()
  await bar.settle()
  assert.equal(bar.diffText(), "+4 −2")
  t.mock.timers.tick(1_000)
  assert.equal(bar.reads.get("diff"), 2)
})
