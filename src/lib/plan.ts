/**
 * Pure layout planner. Given the rendered text of every candidate segment and
 * the available columns, it decides which segments fit in one line.
 *
 * Priority (highest first): model, status, context meter, speed, cost — those
 * are always rendered. Optional segments are added while they fit, in order:
 * elapsed time, uncommitted diff, branch, folder, total tokens, cache %, the
 * "used/limit" context detail. If there is spare room, the context meter
 * widens from 8 to 12 blocks.
 */

export type PlanStatus = "idle" | "busy" | "retry" | undefined

export type PlanInput = {
  /** Columns available for the bar (terminal width minus padding). */
  cols: number
  /** Model label, e.g. "GPT-5/codex"; empty string when unknown. */
  name: string
  status: PlanStatus
  /** Pre-rendered context percent, e.g. " 62%". */
  ctxPctText: string
  /** Pre-rendered "used/limit", e.g. "124k/200k"; empty when no limit. */
  ctxLimitText: string
  /** Pre-rendered speed, e.g. "~ 62 t/s". */
  rateShown: string
  /** Pre-rendered cost, e.g. "$1.23". */
  spent: string
  /** Pre-rendered elapsed time, e.g. "3m 07s". */
  elapsed: string
  /** Pre-rendered diff, e.g. "+12 −3"; empty when the tree is clean. */
  diffText: string
  branchName?: string
  dirName?: string
  /** Pre-rendered total tokens, e.g. "124k". */
  tokensText: string
  /** Pre-rendered cache percent, e.g. " 87%". */
  cachePctText: string
}

export type PlanResult = {
  dir: boolean
  branch: boolean
  diff: boolean
  time: boolean
  tokens: boolean
  cache: boolean
  limit: boolean
  meterWidth: number
}

const SEPARATOR = 2

export function planSegments(input: PlanInput): PlanResult {
  const cols = Math.max(0, input.cols)

  let meterWidth = 8
  let used = 0
  let blocks = 0
  const add = (width: number) => {
    used += width
    blocks += 1
  }

  // Always-on segments.
  if (input.name) add(input.name.length + 2) // [name]
  if (input.status === "busy") add(1) // ●
  else if (input.status === "retry") add(7) // ● retry
  add(meterWidth + 1 + input.ctxPctText.length) // meter + space + percent
  add(2 + input.rateShown.length) // ⚡ + space + speed
  add(input.spent.length) // $
  used += Math.max(0, blocks - 1)

  const out = { dir: false, branch: false, diff: false, time: false, tokens: false, cache: false, limit: false }
  const take = (width: number, key: keyof typeof out) => {
    if (used + width + SEPARATOR > cols) return false
    used += width + SEPARATOR
    out[key] = true
    return true
  }

  take(input.elapsed.length, "time")
  if (input.diffText) take(input.diffText.length, "diff")
  if (input.branchName) take(input.branchName.length + 2, "branch") // ⎇ + space
  if (input.dirName) take(input.dirName.length + 2, "dir") // 📁 + space
  take(input.tokensText.length + 4, "tokens") // " tok"
  take(input.cachePctText.length + 6, "cache") // "cache "
  if (input.ctxLimitText && out.cache) take(input.ctxLimitText.length + 1, "limit")
  if (used + 4 <= cols) {
    meterWidth = 12
    used += 4
  }

  return { ...out, meterWidth }
}
