import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { test } from "node:test"
import path from "node:path"
import { fileURLToPath } from "node:url"

// The host validates a plugin package through its root export: with only the
// "./tui" subpath in `exports` the entry is listed but never instantiated
// (ID "-" in `opencode plugin list`), so the bar never claims the footer slot.
// See issue #25 — the package must carry a root export pointing at a module
// that is safe to load in any host context.

const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..")
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as {
  version: string
  exports: Record<string, string>
}

test("package exports a root entry so the host instantiates the plugin", () => {
  const entry = pkg.exports?.["."]
  assert.equal(typeof entry, "string", 'exports["."] must be a path')
  assert.ok(existsSync(path.join(root, entry)), `root entry ${entry} must exist`)
})

test("both root versions in the lockfile match the package", () => {
  const lock = JSON.parse(readFileSync(path.join(root, "package-lock.json"), "utf8"))
  assert.equal(lock.version, pkg.version)
  assert.equal(lock.packages[""].version, pkg.version)
})

test("package readers can reach the other language and documentation on GitHub", () => {
  const base = `https://github.com/pavelmiskevich/opencode-pulsebar/blob/v${pkg.version}/`
  for (const suffix of ["", ".ru"]) {
    const readme = readFileSync(path.join(root, `README${suffix}.md`), "utf8")
    const other = suffix ? "README.md" : "README.ru.md"
    for (const file of [other, `docs/MANUAL${suffix}.md`, "CHANGELOG.md", "CONTRIBUTING.md"]) {
      assert.ok(readme.includes(`](${base}${file})`), file)
      assert.ok(existsSync(path.join(root, file)), file)
    }
    assert.doesNotMatch(readme, /\]\(\.\//)
    assert.doesNotMatch(readme, /opencode-pulsebar\/blob\/main\//)
  }
})

test("package exports the tui entry at the documented subpath", () => {
  assert.equal(pkg.exports?.["./tui"], "./src/tui.tsx")
  assert.ok(existsSync(path.join(root, pkg.exports["./tui"])))
})

test("root entry is a plugin the host accepts: id plus setup, no tui-only imports", () => {
  const source = readFileSync(path.join(root, pkg.exports["."]), "utf8")
  assert.match(source, /id:\s*"pulsebar"/, 'default export must carry id "pulsebar"')
  assert.match(source, /setup\s*\(/, "default export must define setup")
  for (const forbidden of ["solid-js", "@opentui", "./tui.tsx", "@opencode/plugin/tui"]) {
    assert.ok(!source.includes(forbidden), `root entry must never import ${forbidden}`)
  }
})
