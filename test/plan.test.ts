import assert from "node:assert/strict"
import { test } from "node:test"
import { lineWidth, planSegments, plannedChildren, type PlanInput, type PlanResult } from "../src/lib/plan.ts"

function input(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    cols: 120,
    name: "GPT-5",
    status: "idle",
    ctxPctText: " 62%",
    ctxPct: 62,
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

/**
 * The always-on shape the planner must never exceed: what the line costs when
 * every optional segment is off. It is fixed here on purpose — asking the
 * planner at the same width would let it spend the columns a sweep is testing.
 */
const REQUIRED_ONLY: PlanResult = {
  dir: false,
  branch: false,
  diff: false,
  time: false,
  tokens: false,
  cache: false,
  limit: false,
  meterWidth: 8,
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

// Issue #27: the bar wrapped to two lines because the planner paid `.length`
// while the host renderer pays terminal cells (⚡ and ⏱ are 2 columns each)
// and charges a gap for every flex child — the flexGrow spacer included.

test("the planned line is measured like the host renders it: children, cells, gaps", () => {
  const wide = input({ cols: 200 })
  const plan = planSegments(wide)
  assert.deepEqual(plannedChildren(wide, plan), [
    "[GPT-5]",
    "📁 my-app",
    "⎇ main",
    "▰▰▰▰▰▰▰▱▱▱▱▱  62% 124k/200k",
    "⚡    0 t/s",
    "+12 −3",
    "124k tok",
    "cache  87%",
    "⏱ 3m 07s",
    "$1.23",
  ])
  assert.equal(lineWidth(wide, plan), 108) // exact, because it must never exceed cols
})

test("regression #27: the screenshot's data fits one line at every terminal width", () => {
  const shot = input({
    name: "Qwen3.8-Flash-Next (local)",
    status: "busy",
    ctxPctText: " 52%",
    ctxLimitText: "68.0K/131k",
    spent: "$0.00",
    elapsed: "13d 23h",
    diffText: "",
    branchName: "feat/manual-production-deploy",
    dirName: "TgBotIG9",
    tokensText: "68.0K",
    cachePctText: " 87%",
  })
  const required = lineWidth(shot, REQUIRED_ONLY)
  let checked = 0
  for (let cols = 0; cols <= 200; cols++) {
    const plan = planSegments({ ...shot, cols })
    if (required > cols) continue // the required set alone cannot fit
    checked++
    assert.ok(lineWidth(shot, plan) <= cols, `cols=${cols} planned ${lineWidth(shot, plan)} would wrap`)
  }
  assert.equal(checked, 201 - required, "the sweep skips nothing but widths that cannot fit")
})

test("no layout outgrows its columns: the one-line invariant for default data", () => {
  const required = lineWidth(input(), REQUIRED_ONLY)
  let checked = 0
  for (let cols = 0; cols <= 200; cols++) {
    const plan = planSegments(input({ cols }))
    if (required > cols) continue
    checked++
    assert.ok(lineWidth(input(), plan) <= cols, `cols=${cols} planned ${lineWidth(input(), plan)} would wrap`)
  }
  assert.equal(checked, 201 - required, "the sweep skips nothing but widths that cannot fit")
})

// Issue #15: at a 50-column terminal (46 after padding) the planner kept the
// elapsed-time segment although the rendered line — icons, prefixes and flex
// gaps included — needed more columns. Acceptance: plan with rendered column
// widths, and boundary tests for optional segments entering exactly when
// their columns enter, with wide glyphs and meter growth 8→12 included.

test("regression #15: the issue's exact input drops time at 46 columns", () => {
  const tight = input({ cols: 46, diffText: "", branchName: undefined, dirName: undefined })
  const plan = planSegments(tight)
  assert.equal(plan.time, false)
  assert.equal(plan.tokens, false)
  assert.equal(plan.cache, false)
  assert.equal(plan.limit, false)
  assert.equal(plan.meterWidth, 12, "the columns freed by the dropped segments still go into the meter")
  assert.ok(lineWidth(tight, plan) <= 46, `planned ${lineWidth(tight, plan)} exceeds 46`)
})

// The meter growth #15 asks for is an ENTRY: the meter widens exactly when the
// columns for four more cells appear. The full default data wobbles at narrow
// widths (dropped segments free those columns), so the probe pins every segment
// off except the branch and measures the true threshold.
test("#15 boundary: the meter grows 8 → 12 exactly when its columns enter", () => {
  const pin = { diffText: "", elapsed: "", tokensText: "", cachePctText: "", ctxLimitText: "", dirName: undefined, branchName: "ab" }
  let first = -1
  for (let cols = 0; cols <= 160; cols++) {
    if (planSegments(input({ ...pin, cols })).meterWidth === 12) {
      first = cols
      break
    }
  }
  assert.notEqual(first, -1, "the meter must widen at some width")
  assert.equal(planSegments(input({ ...pin, cols: first - 1 })).meterWidth, 8, `${first - 1} is one column short`)
  const plan = planSegments(input({ ...pin, cols: first }))
  assert.equal(plan.meterWidth, 12)
  assert.ok(lineWidth(input(pin), plan) <= first, `at ${first} the line measures ${lineWidth(input(pin), plan)}`)
})

test("#15 boundary: time enters exactly at the width its rendered line needs", () => {
  const probe = input({ diffText: "", branchName: undefined, dirName: undefined })
  let first = -1
  for (let cols = 0; cols <= 160; cols++) {
    if (planSegments({ ...probe, cols }).time) {
      first = cols
      break
    }
  }
  assert.notEqual(first, -1, "time must come back at some width")
  assert.equal(planSegments({ ...probe, cols: first - 1 }).time, false, `${first - 1} is one column short`)
  const plan = planSegments({ ...probe, cols: first })
  assert.equal(plan.time, true)
  assert.ok(lineWidth(probe, plan) <= first, `at ${first} the line measures ${lineWidth(probe, plan)}`)
})

test("#15 boundary: a CJK branch pays its columns at the entry, at one and the same width", () => {
  const pin = { diffText: "", elapsed: "", tokensText: "", cachePctText: "", ctxLimitText: "", dirName: undefined }
  const ascii = { ...pin, branchName: "ab" }
  const cjk = { ...pin, branchName: "项目" }
  const enters = (overrides: Partial<PlanInput>) => {
    for (let cols = 0; cols <= 160; cols++) {
      if (planSegments(input({ ...overrides, cols })).branch) return cols
    }
    return -1
  }
  const asciiFirst = enters(ascii)
  const cjkFirst = enters(cjk)
  assert.notEqual(asciiFirst, -1, "the branch must enter at some width")
  assert.equal(cjkFirst, asciiFirst + 2, "项目 enters exactly two columns later than ab")
  assert.equal(planSegments(input({ ...ascii, cols: cjkFirst - 1 })).branch, true, "ab is already visible one column short for 项目")
  assert.equal(planSegments(input({ ...cjk, cols: cjkFirst - 1 })).branch, false, "项目 is not yet visible one column short")
  const plan = planSegments(input({ ...cjk, cols: cjkFirst }))
  assert.ok(lineWidth(input(cjk), plan) <= cjkFirst, `at ${cjkFirst} the line measures ${lineWidth(input(cjk), plan)}`)
})

test("#15 wide glyphs: a CJK branch pays columns, not characters", () => {
  const ascii = input({ branchName: "ab" })
  const cjk = input({ branchName: "项目" })
  const asciiPlan = planSegments({ ...ascii, cols: 160 })
  const cjkPlan = planSegments({ ...cjk, cols: 160 })
  assert.ok(plannedChildren(cjk, cjkPlan).some((kid) => kid.includes("项目")))
  assert.equal(lineWidth(cjk, cjkPlan) - lineWidth(ascii, asciiPlan), 2, "项目 costs two more cells than ab")
})
