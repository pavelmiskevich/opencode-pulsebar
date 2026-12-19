import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { test } from "node:test"

// Shape of the published plugin package, pinned by issue #25: the host
// validates a plugin package by its ROOT export. Without "." in package.json
// the entry is recognized but never initialized — the bar silently never
// loads. These assertions are the regression guard for that failure mode.

const ROOT = fileURLToPath(new URL("..", import.meta.url))
const pkg = JSON.parse(readFileSync(ROOT + "package.json", "utf8")) as {
  name: string
  files?: string[]
  exports?: Record<string, string>
}

function exportsPath(subpath: string): string | undefined {
  const target = pkg.exports?.[subpath]
  return target?.startsWith("./") ? ROOT + target.slice(2) : undefined
}

test("package: has a root export so the host initializes the package", () => {
  assert.ok(pkg.exports?.["."], 'package.json must declare exports["."]')
  const entry = exportsPath(".")
  assert.ok(entry, 'exports["."] must point at a ./ file')
  assert.ok(readFileSync(entry, "utf8").length > 0, "the root export must resolve to a file")
})

test("package: keeps the ./tui export pointing at the status line", () => {
  const tui = exportsPath("./tui")
  assert.ok(tui, "./tui must resolve to a ./ file")
  assert.ok(tui.endsWith("src/tui.tsx"), "./tui must resolve to src/tui.tsx")
  assert.ok(readFileSync(tui, "utf8").length > 0, "src/tui.tsx must exist")
})

test("package: mirrors the documented form with a ./server export", () => {
  assert.ok(pkg.exports?.["./server"], 'package.json must declare exports["./server"]')
  const server = exportsPath("./server")
  assert.ok(server, 'exports["./server"] must point at a ./ file')
  assert.ok(readFileSync(server, "utf8").length > 0, "the ./server export must resolve to a file")
})

test("package: the root module stays a TUI-free no-op", () => {
  const source = readFileSync(exportsPath(".")!, "utf8")
  assert.doesNotMatch(source, /(from|require\()\s*["'][^"']*(solid|@opentui|\.\/tui)/)
})

test("package: ships every directory the exports point into", () => {
  assert.ok((pkg.files ?? []).includes("src"), "files must include src")
})
