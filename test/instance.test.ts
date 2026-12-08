import assert from "node:assert/strict"
import { test } from "node:test"
import { claimInstance, releaseInstance, type InstanceStore } from "../src/lib/instance.ts"

const KEY = "test-pulsebar"

test("claimInstance: the first claim starts at generation 1", () => {
  const store: InstanceStore = {}
  const token = claimInstance(store, KEY, "v1")
  assert.equal(token.version, "v1")
  assert.equal(token.generation, 1)
  assert.equal(store[KEY]?.token, token)
})

test("claimInstance: a re-claim retires the predecessor before installing itself", () => {
  const store: InstanceStore = {}
  const seen: unknown[] = []
  const first = claimInstance(store, KEY, "v1", () => seen.push(store[KEY]?.token))
  const second = claimInstance(store, KEY, "v1")
  assert.deepEqual(
    [...seen],
    [first],
  ) // retired while it is still the current entry
  assert.equal(second.generation, 2)
  assert.equal(store[KEY]?.token, second)
})

test("claimInstance: a version change restarts the generation", () => {
  const store: InstanceStore = {}
  claimInstance(store, KEY, "v1")
  claimInstance(store, KEY, "v1")
  const fresh = claimInstance(store, KEY, "v2")
  assert.equal(fresh.version, "v2")
  assert.equal(fresh.generation, 1)
})

test("releaseInstance: only the current owner leaves the store", () => {
  const store: InstanceStore = {}
  const first = claimInstance(store, KEY, "v1")
  const second = claimInstance(store, KEY, "v1")
  releaseInstance(store, KEY, first) // a retired instance must not evict the living one
  assert.equal(store[KEY]?.token, second)
  releaseInstance(store, KEY, second)
  assert.equal(store[KEY], undefined)
})

test("claimInstance: a retired predecessor's callback runs exactly once", () => {
  const store: InstanceStore = {}
  let calls = 0
  claimInstance(store, KEY, "v1", () => calls++)
  claimInstance(store, KEY, "v1")
  claimInstance(store, KEY, "v1")
  assert.equal(calls, 1)
})
