import assert from "node:assert/strict"
import { test } from "node:test"
import { tickIntervalMs } from "../src/lib/guard.ts"
import {
  CALIBRATION_MAX,
  CALIBRATION_MIN,
  CALIBRATION_START,
  CHARS_PER_TOKEN,
  INITIAL_RATE,
  SETTLED_HOLD_MS,
  calibrate,
  calibrateFor,
  charsPerTokenFor,
  modelKey,
  observeWindow,
  observedCharsPerToken,
  openTurn,
  sampleRate,
  smoothRate,
  turnAverage,
  updateRate,
} from "../src/lib/rate.ts"

// ---------------------------------------------------------------- sampling

test("sampleRate: chars → tokens per second at 4 chars/token", () => {
  assert.equal(sampleRate(400, 1), 100)
  assert.equal(sampleRate(0, 1), 0)
})

test("sampleRate: tiny windows are clamped to 0.25s so a burst cannot explode", () => {
  assert.equal(sampleRate(400, 0.001), 400)
})

test("sampleRate: a calibrated chars-per-token replaces the rough constant", () => {
  assert.equal(sampleRate(800, 1, 8), 100)
  assert.equal(sampleRate(800, 2, 8), 50)
})

test("sampleRate: a bogus chars-per-token falls back to the default", () => {
  assert.equal(sampleRate(400, 1, 0), 100)
  assert.equal(sampleRate(400, 1, Number.NaN), 100)
})

test("smoothRate: pulls the previous value toward the sample at 40%", () => {
  assert.equal(smoothRate(0, 100, true), 40)
  assert.equal(smoothRate(40, 100, true), 64)
})

test("one second of active silence retains 60% per 250 ms tick", () => {
  let value = 100
  const samples = []
  for (let ms = 0; ms < 1_000; ms += tickIntervalMs(true)) {
    value = smoothRate(value, 0, true)
    samples.push(Number(value.toFixed(2)))
  }
  assert.deepEqual(samples, [60, 36, 21.6, 12.96])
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

// ------------------------------------------------------------- calibration

test("CHARS_PER_TOKEN is the documented pre-calibration constant", () => {
  assert.equal(CHARS_PER_TOKEN, 4)
  assert.equal(CALIBRATION_START, 4)
})

test("observedCharsPerToken: the ratio measured from one completed step", () => {
  assert.equal(observedCharsPerToken(400, 100), 4)
  assert.equal(observedCharsPerToken(800, 100), 8)
})

test("observedCharsPerToken: no characters or no usage is not a measurement", () => {
  assert.equal(observedCharsPerToken(0, 100), undefined)
  assert.equal(observedCharsPerToken(400, 0), undefined)
  assert.equal(observedCharsPerToken(Number.NaN, 100), undefined)
  assert.equal(observedCharsPerToken(400, Number.NaN), undefined)
})

test("observedCharsPerToken: ratios outside the sane range are rejected", () => {
  assert.equal(observedCharsPerToken(100_000, 10), undefined)
  assert.equal(observedCharsPerToken(1, 10_000), undefined)
  assert.equal(observedCharsPerToken(CALIBRATION_MIN * 10, 10), CALIBRATION_MIN)
  assert.equal(observedCharsPerToken(CALIBRATION_MAX * 10, 10), CALIBRATION_MAX)
})

test("calibrate: the first measurement pulls the start value at 40%", () => {
  assert.equal(calibrate(4, 400, 50), 5.6)
})

test("calibrate: repeated steps converge on the observed ratio", () => {
  let value = CALIBRATION_START
  for (let i = 0; i < 40; i++) value = calibrate(value, 800, 100)
  assert.ok(Math.abs(value - 8) < 0.01, `expected ~8, got ${value}`)
})

test("calibrate: garbage samples leave the coefficient alone", () => {
  assert.equal(calibrate(5.6, 0, 100), 5.6)
  assert.equal(calibrate(5.6, 400, 0), 5.6)
  assert.equal(calibrate(5.6, 1_000_000, 1), 5.6)
})

test("modelKey: provider and model, variant only when it is not the default", () => {
  assert.equal(modelKey("anthropic", "claude-opus-4.1"), "anthropic/claude-opus-4.1")
  assert.equal(modelKey("anthropic", "claude-opus-4.1", "default"), "anthropic/claude-opus-4.1")
  assert.equal(modelKey("anthropic", "claude-opus-4.1", "thinking"), "anthropic/claude-opus-4.1/thinking")
})

test("calibrateFor: every model keeps its own coefficient", () => {
  const first = modelKey("anthropic", "opus")
  const second = modelKey("openrouter", "kimi")
  let map = calibrateFor({}, first, 400, 50)
  map = calibrateFor(map, second, 1000, 50)
  assert.equal(charsPerTokenFor(map, first), 5.6)
  assert.equal(charsPerTokenFor(map, second), 10.4)
  assert.equal(charsPerTokenFor(map, modelKey("other", "model")), CALIBRATION_START)
})

test("calibrateFor: an unknown model starts at the default and never breaks sampling", () => {
  const map = calibrateFor({}, modelKey("a", "b"), 400, 50)
  assert.equal(charsPerTokenFor(map, modelKey("c", "d")), CALIBRATION_START)
  assert.equal(sampleRate(400, 1, charsPerTokenFor(map, modelKey("c", "d"))), 100)
})

// --------------------------------------------------------- turn accounting

test("openTurn: a fresh turn has measured nothing yet", () => {
  assert.deepEqual(openTurn(1000), { startedAt: 1000, activeMs: 0, chars: 0 })
})

test("observeWindow: only windows that carried text count as active time", () => {
  let turn = openTurn(0)
  turn = observeWindow(turn, 0, 1000, 120) // streaming
  turn = observeWindow(turn, 1000, 40_000, 0) // waiting on a shell tool
  turn = observeWindow(turn, 40_000, 41_000, 60) // streaming again
  assert.equal(turn.activeMs, 2000)
  assert.equal(turn.chars, 180)
})

test("observeWindow: a negative or empty window cannot add time", () => {
  let turn = observeWindow(openTurn(0), 0, 1000, 10)
  turn = observeWindow(turn, 2000, 1000, 10)
  assert.equal(turn.activeMs, 1000)
})

test("turnAverage: output tokens over active seconds, tool pauses excluded", () => {
  let turn = observeWindow(openTurn(0), 0, 1000, 200)
  turn = observeWindow(turn, 1000, 61_000, 0) // a minute of waiting on tools
  turn = observeWindow(turn, 61_000, 62_000, 200)
  const average = turnAverage(turn, 100, CHARS_PER_TOKEN)
  assert.equal(average, 50)
})

test("turnAverage: without active time there is no average to show", () => {
  assert.equal(turnAverage(observeWindow(openTurn(0), 0, 1000, 0), 100, CHARS_PER_TOKEN), undefined)
  assert.equal(turnAverage(openTurn(0), 0, CHARS_PER_TOKEN), undefined)
})

test("turnAverage: falls back to calibrated characters when usage is missing", () => {
  const turn = observeWindow(openTurn(0), 0, 1000, 800)
  assert.equal(turnAverage(turn, 0, 8), 100)
})

// ----------------------------------------------------------- live/settled

test("updateRate: streaming reads as live", () => {
  const next = updateRate(INITIAL_RATE, { now: 1000, instant: 100, active: true })
  assert.equal(next.phase, "live")
  assert.equal(next.value, 40)
})

test("updateRate: a resumed turn replaces a settled value with the live one", () => {
  const settled = updateRate(INITIAL_RATE, { now: 1000, instant: 0, active: false, turnEnded: true, average: 38 })
  const resumed = updateRate(settled, { now: 2000, instant: 100, active: true })
  assert.equal(resumed.phase, "live")
  assert.equal(resumed.value, 62.8)
})

test("updateRate: a finished turn settles on its average, without the live mark", () => {
  const live = updateRate(INITIAL_RATE, { now: 1000, instant: 80, active: true })
  const settled = updateRate(live, { now: 2000, instant: 0, active: false, turnEnded: true, average: 38 })
  assert.equal(settled.phase, "settled")
  assert.equal(settled.value, 38)
  assert.equal(settled.settledAt, 2000)
})

test("updateRate: settling keeps the average for later turns and stats", () => {
  let state = updateRate(INITIAL_RATE, { now: 1000, instant: 80, active: true })
  state = updateRate(state, { now: 2000, instant: 0, active: false, turnEnded: true, average: 38 })
  state = updateRate(state, { now: 3000, instant: 0, active: false })
  assert.equal(state.average, 38)
})

test("updateRate: a settled value holds still for the whole hold window", () => {
  let state = updateRate(INITIAL_RATE, { now: 1000, instant: 80, active: true })
  state = updateRate(state, { now: 2000, instant: 0, active: false, turnEnded: true, average: 60 })
  const held = updateRate(state, { now: 2000 + SETTLED_HOLD_MS - 1000, instant: 0, active: false })
  assert.equal(held.phase, "settled")
  assert.equal(held.value, 60)
})

test("updateRate: after the hold the settled value fades out to a dim zero", () => {
  let state = updateRate(INITIAL_RATE, { now: 1000, instant: 80, active: true })
  state = updateRate(state, { now: 2000, instant: 0, active: false, turnEnded: true, average: 60 })
  let now = 2000 + SETTLED_HOLD_MS
  for (let i = 0; i < 40; i++) {
    now += 1000
    state = updateRate(state, { now, instant: 0, active: false })
  }
  assert.equal(state.phase, "idle")
  assert.equal(state.value, 0)
  assert.equal(state.average, 60)
})

test("updateRate: a live value that fades with no average measured goes idle", () => {
  let state = updateRate(INITIAL_RATE, { now: 1000, instant: 80, active: true })
  let now = 1000
  for (let i = 0; i < 40; i++) {
    now += 1000
    state = updateRate(state, { now, instant: 0, active: false })
  }
  assert.equal(state.phase, "idle")
  assert.equal(state.value, 0)
  assert.equal(state.average, undefined)
})

test("updateRate: idle stays at a dim zero until the next turn", () => {
  const idle = updateRate(INITIAL_RATE, { now: 1000, instant: 0, active: false })
  assert.deepEqual(idle, { phase: "idle", value: 0, settledAt: 0, average: undefined })
})

test("updateRate: a turn that ends on the same tick as its last characters still settles on its average", () => {
  let state = updateRate(INITIAL_RATE, { now: 1000, instant: 80, active: true })
  state = updateRate(state, { now: 2000, instant: 20, active: false, turnEnded: true, average: 42 })
  assert.equal(state.phase, "settled")
  assert.equal(state.value, 42)
  // and it holds there instead of sliding away
  const held = updateRate(state, { now: 2500, instant: 0, active: false })
  assert.equal(held.phase, "settled")
  assert.equal(held.value, 42)
})

test("updateRate: a stream that dies without a finished turn never shows an older average", () => {
  let state = updateRate(INITIAL_RATE, { now: 1000, instant: 80, active: true })
  state = updateRate(state, { now: 2000, instant: 0, active: false, turnEnded: true, average: 60 })
  let now = 2000
  for (let i = 0; i < 40; i++) {
    now += 1000
    state = updateRate(state, { now, instant: 0, active: false })
  }
  assert.equal(state.phase, "idle")
  // the next turn is cut short: it streams, then stops with no turn end at all
  state = updateRate(state, { now, instant: 80, active: true })
  const shown: number[] = []
  for (let i = 0; i < 40; i++) {
    now += 1000
    state = updateRate(state, { now, instant: 0, active: false })
    if (state.phase === "settled") shown.push(state.value)
  }
  assert.deepEqual(shown, [], "the fading live value must not be dressed up as an average")
  assert.equal(state.phase, "idle")
  assert.equal(state.value, 0)
  assert.equal(state.average, 60, "kept for the statistics, but never shown as this turn's average")
})

test("updateRate: late characters while the host already reports idle still read live", () => {
  const state = updateRate(INITIAL_RATE, { now: 1000, instant: 50, active: false })
  assert.equal(state.phase, "live")
})
