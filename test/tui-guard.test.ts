import { strict as assert } from "node:assert"
import { test } from "node:test"
import { mount } from "./tui-host.ts"

test("a cost failure on mount leaves the branch and speed visible", (t) => {
  const bar = mount(t, "cost")
  assert.match(bar.line, /main.*⚡.*\$0\.00/)
  assert.equal(bar.reads.get("cost"), 1)
  assert.equal(bar.errors.length, 1)
  assert.equal(bar.released(), 0)
})

test("a branch failure on mount hides only the branch", (t) => {
  const bar = mount(t, "branch")
  assert.doesNotMatch(bar.line, /⎇|main/)
  assert.match(bar.line, /⚡.*\$1\.25/)
  assert.equal(bar.errors.length, 1)
  assert.equal(bar.released(), 0)
})

for (const source of ["route", "session", "messages", "model", "status", "cost", "branch", "location", "folder", "theme"]) {
  test(`reactive ${source} failures count once each and release the slot on the third`, (t) => {
    const bar = mount(t)
    bar.start()
    bar.stream(20, 100)
    bar.finish(10)
    const cleared = bar.cleared()
    for (let n = 1; n <= 3; n++) {
      const before = bar.reads.get(source) ?? 0
      bar.fail([source])
      assert.equal(bar.reads.get(source), before + 1)
      assert.equal(bar.released(), n === 3 ? 1 : 0)
      assert.equal(bar.cleared(), cleared + (n === 3 ? 1 : 0))
      bar.fail([])
      t.mock.timers.tick(1_000)
    }
    assert.equal(bar.errors.length, 2)
    assert.match(bar.errors[0], new RegExp(`${source} unavailable`))
    assert.match(bar.errors[1], /disabled after 3/)
    assert.equal(bar.released(), 1)
  })
}

test("a failed message list is shared by all readers during a turn", (t) => {
  const bar = mount(t)
  bar.start()
  const before = bar.reads.get("messages")!
  bar.fail(["messages"])
  bar.stream(40, 250)
  assert.equal(bar.reads.get("messages"), before + 1)
  assert.equal(bar.errors.length, 1)
  assert.equal(bar.released(), 0)
  bar.fail([])
  bar.finish(25)
  assert.match(bar.stats(), /^now\s+✓\s*100 t\/s/)
})

test("failed event subscriptions leave the other segments available", (t) => {
  const bar = mount(t, "session.status", "session.text.delta")
  assert.match(bar.line, /main.*⚡.*\$1\.25/)
  assert.equal(bar.errors.length, 2)
  assert.equal(bar.released(), 0)
})

test("rejected diff requests use the same failure window", async (t) => {
  const bar = mount(t, "diff")
  for (let n = 1; n <= 3; n++) {
    t.mock.timers.tick(5_000)
    await Promise.resolve()
    assert.equal(bar.released(), n === 3 ? 1 : 0)
  }
  assert.equal(bar.errors.length, 2)
  assert.match(bar.errors[0], /diff unavailable/)
})

test("an empty VCS answer and a missing repository are routine", async (t) => {
  const bar = mount(t)
  t.mock.timers.tick(5_000)
  await Promise.resolve()
  assert.ok((bar.reads.get("diff") ?? 0) > 0) // status was fetched and came back clean
  assert.equal(bar.errors.length, 0)
  bar.noRepo()
  const fetched = bar.reads.get("diff") ?? 0
  t.mock.timers.tick(5_000)
  await Promise.resolve()
  assert.equal(bar.reads.get("diff"), fetched) // no path means no request at all
  assert.equal(bar.errors.length, 0) // and no failure to count
  assert.equal(bar.released(), 0)
})

test("a path read failure during a diff refresh counts once and never rejects", async (t) => {
  const bar = mount(t)
  t.mock.timers.tick(5_000)
  await Promise.resolve()
  bar.fail(["folder"])
  t.mock.timers.tick(5_000)
  await Promise.resolve()
  t.mock.timers.tick(5_000)
  await Promise.resolve()
  assert.equal(bar.errors.length, 1) // the reason is logged once, not per refresh
  assert.match(bar.errors[0], /folder unavailable/)
  assert.equal(bar.released(), 0)
  assert.equal(bar.cleared(), 0)
})

test("shutdown during synchronous slot registration still releases the slot", (t) => {
  const bar = mount(t, "messages", "cost", "branch")
  assert.equal(bar.released(), 1)
  assert.equal(bar.errors.length, 4)
})

test("a failure older than five minutes does not count toward shutdown", (t) => {
  const bar = mount(t, "cost")
  bar.fail([])
  t.mock.timers.tick(300_001)
  bar.fail(["branch", "messages"])
  assert.equal(bar.released(), 0)
  bar.fail(["branch", "messages", "status"])
  assert.equal(bar.released(), 1)
})

test("a failed session lookup leaves independent data visible on a session route", (t) => {
  const bar = mount(t, "session")
  assert.match(bar.line, /main.*⚡.*0s.*\$1\.25/)
  assert.equal(bar.errors.length, 1)
})
