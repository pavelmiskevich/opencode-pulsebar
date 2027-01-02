import assert from "node:assert/strict"
import { test } from "node:test"
import {
  FAILURE_LIMIT,
  FAILURE_WINDOW_MS,
  isDown,
  reasonFor,
  recordFailure,
  tickIntervalMs,
  type Failure,
} from "../src/lib/guard.ts"

const failure = (name: string, at: number, reason = `${name} exploded`): Failure => ({ name, at, reason })

test("recordFailure: keeps recent failures and counts the panel down at the limit", () => {
  assert.equal(FAILURE_LIMIT, 3)
  let failures: Failure[] = []
  for (let i = 0; i < FAILURE_LIMIT - 1; i++) {
    failures = recordFailure(failures, failure("meter", i * 60_000))
    assert.equal(isDown(failures), false)
  }
  failures = recordFailure(failures, failure("cost", 2 * 60_000))
  assert.equal(isDown(failures), true)
})

test("recordFailure: failures older than the window are trimmed", () => {
  let failures: Failure[] = []
  for (const at of [0, 60_000, 120_000]) failures = recordFailure(failures, failure("meter", at))
  assert.equal(isDown(failures), true)
  // The newest failure is 421 s old: the three before it fell out of the window.
  failures = recordFailure(failures, failure("branch", 421_000))
  assert.deepEqual(
    failures.map((f) => f.at),
    [421_000],
  )
  assert.equal(isDown(failures), false)
})

test("recordFailure: a failure exactly at the window edge still counts", () => {
  const failures = recordFailure([failure("meter", 0)], failure("branch", FAILURE_WINDOW_MS))
  assert.equal(failures.length, 2)
})

test("reasonFor: the first reason a segment gave is the one that stays", () => {
  assert.equal(reasonFor([], "meter", 0), undefined)
  let failures = recordFailure([], failure("meter", 0, "first"))
  failures = recordFailure(failures, failure("meter", 1_000, "second"))
  assert.equal(reasonFor(failures, "meter", FAILURE_WINDOW_MS), "first")
  assert.equal(reasonFor(failures, "meter", FAILURE_WINDOW_MS + 1), "second")
  assert.equal(reasonFor(failures, "meter", FAILURE_WINDOW_MS + 1_001), undefined)
  assert.equal(reasonFor(failures, "cost", 1_000), undefined)
})

test("tickIntervalMs: four hertz while streaming, one hertz idle", () => {
  assert.equal(tickIntervalMs(false), 1000)
  assert.equal(tickIntervalMs(true), 250)
  assert.equal(tickIntervalMs(false) / tickIntervalMs(true), 4)
})

test("simulation: a segment throwing every render hides itself, logs once, drops the panel", () => {
  let failures: Failure[] = []
  const logged: string[] = []
  let down = false
  for (let render = 0; render < 10 && !down; render++) {
    let value: string | undefined = "rendered"
    try {
      throw new Error("meter exploded")
    } catch (error) {
      // What the tui wrapper does on a throwing segment: hide it, keep the line.
      if (reasonFor(failures, "meter", render * 1_000) === undefined) logged.push(String(error))
      failures = recordFailure(failures, failure("meter", render * 1_000, "meter exploded"))
      value = undefined
    }
    assert.equal(value, undefined) // the segment is gone…
    down = isDown(failures) // …and the line itself keeps rendering
  }
  assert.equal(down, true) // after three throws the panel steps down
  assert.equal(failures.length, FAILURE_LIMIT)
  assert.equal(logged.length, 1) // the reason is written once, not ten times
})
