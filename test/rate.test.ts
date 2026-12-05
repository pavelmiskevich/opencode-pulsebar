import assert from "node:assert/strict"
import { test } from "node:test"
import { CHARS_PER_TOKEN, sampleRate, smoothRate } from "../src/lib/rate.ts"

test("sampleRate: chars → tokens per second at 4 chars/token", () => {
  assert.equal(sampleRate(400, 1), 100)
  assert.equal(sampleRate(0, 1), 0)
})

test("sampleRate: tiny windows are clamped to 0.25s so a burst cannot explode", () => {
  assert.equal(sampleRate(400, 0.001), 400)
})

test("smoothRate: pulls the previous value toward the sample at 40%", () => {
  assert.equal(smoothRate(0, 100, true), 40)
  assert.equal(smoothRate(40, 100, true), 64)
})

test("smoothRate: while active with no new characters the value drifts toward zero", () => {
  assert.equal(smoothRate(100, 0, true), 60)
})

test("smoothRate: idle fades by half each tick instead of snapping to zero", () => {
  assert.equal(smoothRate(100, 0, false), 50)
  assert.equal(smoothRate(50, 0, false), 25)
})

test("smoothRate: repeated idle ticks fade a value out completely", () => {
  let value = 100
  for (let i = 0; i < 40; i++) value = smoothRate(value, 0, false)
  assert.ok(value < 0.05)
})

test("CHARS_PER_TOKEN is the documented pre-calibration constant", () => {
  assert.equal(CHARS_PER_TOKEN, 4)
})
