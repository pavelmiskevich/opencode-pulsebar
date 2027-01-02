import assert from "node:assert/strict"
import { test } from "node:test"
import { cacheHit, estimateCost, sumTokens, ZERO_TOKENS } from "../src/lib/tokens.ts"

const prices = { input: 2, output: 10, cache: { read: 1, write: 3 } }

test("estimateCost prices reasoning as output and each cache pool separately", () => {
  const pool = { input: 100, output: 10, reasoning: 90, cache: { read: 20, write: 10 } }
  assert.equal(estimateCost(pool, prices), 1_250 / 1_000_000)
  assert.equal(estimateCost({ ...ZERO_TOKENS, reasoning: 1_000_000 }, prices), 10)
  assert.equal(estimateCost(ZERO_TOKENS, prices), 0)
})

test("estimateCost ignores invalid prices and counts while retaining valid contributions", () => {
  for (const invalid of [NaN, Infinity, -Infinity, -1]) {
    const pool = { ...ZERO_TOKENS, input: 100, reasoning: invalid, output: 10 }
    assert.equal(estimateCost(pool, prices), 300 / 1_000_000)
    assert.equal(estimateCost(pool, { ...prices, input: invalid }), 100 / 1_000_000)
    assert.equal(estimateCost(pool, { ...prices, output: invalid }), 200 / 1_000_000)
  }
})

test("sumTokens: every pool counts once", () => {
  assert.equal(
    sumTokens({ input: 10, output: 5, reasoning: 2, cache: { read: 3, write: 1 } }),
    21,
  )
  assert.equal(sumTokens(ZERO_TOKENS), 0)
})

test("cacheHit: share of the prompt served from cache", () => {
  assert.equal(cacheHit(ZERO_TOKENS), 0)
  assert.equal(cacheHit({ input: 50, output: 9, reasoning: 0, cache: { read: 50, write: 0 } }), 50)
  assert.equal(cacheHit({ input: 10, output: 0, reasoning: 0, cache: { read: 90, write: 0 } }), 90)
  // cache writes belong to the prompt side too
  assert.equal(cacheHit({ input: 25, output: 0, reasoning: 0, cache: { read: 50, write: 25 } }), 50)
})

test("partial host data keeps the usable pools", () => {
  const partial = { input: 20, output: 10 } as typeof ZERO_TOKENS
  assert.equal(sumTokens(partial), 30)
  assert.equal(cacheHit(partial), 0)
  const pool = { input: 5, output: NaN, reasoning: Infinity, cache: { read: 5, write: NaN } }
  assert.equal(sumTokens(pool), 10)
  assert.equal(cacheHit(pool), 50)
})
