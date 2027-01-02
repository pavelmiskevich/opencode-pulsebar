import { strict as assert } from "node:assert"
import { test } from "node:test"
import { mount } from "./tui-host.ts"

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
