import { strict as assert } from "node:assert"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"

/**
 * Encoding guards for the files we ship.
 *
 * Both failures here were real: a tool once rewrote a source file as UTF-8 read
 * as Windows-1252, so the bar printed "â—\u008f" where it meant "●", and with a
 * byte-order mark on top. The renderer stays silent about it — only the eyes
 * notice, so the tests notice first.
 */
const ROOTS = ["src", "test", "docs", "."]
const TEXT_EXT = /\.(ts|tsx|js|json|md)$/i

function textFiles(dir: string, depth = 0, into: string[] = []): string[] {
  if (depth > 3) return into
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".git" || entry === "private") continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) textFiles(path, depth + 1, into)
    else if (TEXT_EXT.test(entry)) into.push(path)
  }
  return into
}

const files = ROOTS.reduce<string[]>((all, root) => textFiles(root, 0, all), []).filter(
  (path, index, all) => all.indexOf(path) === index,
)

/** Byte → character, taken from the decoder so the table is never hand-typed. */
const toChar = new Map<number, string>()
for (let byte = 0; byte < 256; byte++) {
  const char = new TextDecoder("windows-1252").decode(new Uint8Array([byte]))
  if (!toChar.has(byte)) toChar.set(byte, char)
}
const bytewise = new Map([...toChar].map(([byte, char]) => [char, byte]))
const strictUtf8 = new TextDecoder("utf-8", { fatal: true })

/** True when a run of characters is UTF-8 bytes that were decoded as Windows-1252. */
function doubleEncoded(run: string): boolean {
  const bytes: number[] = []
  for (const char of run) {
    const byte = bytewise.get(char)
    if (byte === undefined) return false
    bytes.push(byte)
  }
  try {
    const decoded = strictUtf8.decode(new Uint8Array(bytes))
    return decoded !== run && !decoded.includes("\uFFFD")
  } catch {
    return false
  }
}

test("shipped text files start without a byte-order mark", () => {
  assert.ok(files.length > 10, `found only ${files.length} files — the scan is broken`)
  const withBom = files.filter((path) => readFileSync(path, "utf8").startsWith("\uFEFF"))
  assert.deepEqual(withBom, [], `BOM in: ${withBom.join(", ")}`)
})

test("shipped text files carry no replacement characters", () => {
  const broken = files.filter((path) => readFileSync(path, "utf8").includes("\uFFFD"))
  assert.deepEqual(broken, [], `U+FFFD in: ${broken.join(", ")}`)
})

test("shipped text files are UTF-8, never UTF-8 decoded as Windows-1252", () => {
  const offenders = new Map<string, string[]>()
  for (const path of files) {
    const runs = new Set<string>()
    for (const [run] of readFileSync(path, "utf8").matchAll(/[^\x00-\x7F]+/g)) {
      if (doubleEncoded(run)) runs.add(run)
    }
    if (runs.size) offenders.set(path, [...runs])
  }
  const detail = [...offenders].map(([path, runs]) => `${path}: ${runs.map((run) => JSON.stringify(run)).join(" ")}`)
  assert.deepEqual(detail, [], `double-encoded glyphs (write the file as UTF-8): ${detail.join("; ")}`)
})
