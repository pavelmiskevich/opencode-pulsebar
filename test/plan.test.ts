import assert from "node:assert/strict"
import { test } from "node:test"
import { planSegments, type PlanInput } from "../src/lib/plan.ts"

function input(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    cols: 120,
    name: "GPT-5",
    status: "idle",
    ctxPctText: " 62%",
    ctxLimitText: "124k/200k",
    rateShown: "   0 t/s",
    spent: "$1.23",
    elapsed: "3m 07s",
    diffText: "+12 −3",
    branchName: "main",
    dirName: "my-app",
    tokensText: "124k",
    cachePctText: " 87%",
    ...overrides,
  }
}

test("wide terminal: every segment fits and the meter widens", () => {
  const plan = planSegments(input({ cols: 160 }))
  assert.deepEqual(
    { dir: plan.dir, branch: plan.branch, diff: plan.diff, time: plan.time, tokens: plan.tokens, cache: plan.cache, limit: plan.limit },
    { dir: true, branch: true, diff: true, time: true, tokens: true, cache: true, limit: true },
  )
  assert.equal(plan.meterWidth, 12)
})

test("narrow terminal: required segments survive, optional ones drop in priority order", () => {
  // Too tight even for the elapsed-time segment on top of the always-on set.
  const plan = planSegments(input({ cols: 40 }))
  assert.equal(plan.time, false)
  assert.equal(plan.diff, false)
  assert.equal(plan.branch, false)
  assert.equal(plan.dir, false)
  assert.equal(plan.tokens, false)
  assert.equal(plan.cache, false)
  assert.equal(plan.limit, false)
  assert.equal(plan.meterWidth, 8)
})

test("medium terminal: time and diff come back before branch and folder", () => {
  const plan = planSegments(input({ cols: 78 }))
  assert.equal(plan.time, true)
  assert.equal(plan.diff, true)
  assert.equal(plan.branch, true)
})

test("clean tree: diff segment is never planned for an empty diffText", () => {
  const plan = planSegments(input({ cols: 160, diffText: "" }))
  assert.equal(plan.diff, false)
})

test("limit detail only shows when the cache segment made it in", () => {
  const plan = planSegments(input({ cols: 92, branchName: undefined, dirName: undefined }))
  if (plan.limit) assert.equal(plan.cache, true)
})

test("zero columns never produces negative budget or hidden required segments", () => {
  const plan = planSegments(input({ cols: 0 }))
  assert.equal(plan.meterWidth, 8)
  assert.equal(plan.time, false)
})

test("unknown model: layout still plans (name is optional)", () => {
  const plan = planSegments(input({ cols: 160, name: "", status: undefined }))
  assert.equal(plan.meterWidth, 12)
})
