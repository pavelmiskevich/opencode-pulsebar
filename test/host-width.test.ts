import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { test } from "node:test"
import { pathToFileURL } from "node:url"
import { displayWidth } from "../src/lib/format.ts"

// Resolve the renderer's own dependency, including when npm nests it under
// OpenTUI. A host upgrade must exercise its new width table in CI.
const host = createRequire(import.meta.resolve("@opentui/core"))
const { default: hostWidth } = await import(pathToFileURL(host.resolve("string-width")).href)

test("every Unicode scalar gets at least as many columns as OpenTUI charges", () => {
  for (let cp = 0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue
    const glyph = String.fromCodePoint(cp)
    const planned = displayWidth(glyph)
    const rendered = hostWidth(glyph)
    if (planned < rendered) assert.fail(`U+${cp.toString(16)}: planned ${planned}, rendered ${rendered}`)
  }
})

test("common multi-code-point glyphs fit the planned width", () => {
  for (const text of ["⚡️", "1️⃣", "🇬🇹", "e\u0301", "👍🏽", "👨‍👩‍👧", "か\u3099"]) {
    assert.ok(displayWidth(text) >= hostWidth(text), text)
  }
})
