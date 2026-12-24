/**
 * Pure layout planner. Given the rendered text of every candidate segment and
 * the available columns, it decides which segments fit in one line.
 *
 * Widths are terminal cells (`displayWidth`), not string lengths — the host
 * wraps on cells, and `.length` underpays for emoji (issue #27 wrapped the
 * bar to two lines). Every visible child also pays the one-column flex gap
 * around it, including the `flexGrow` spacer that is always rendered.
 *
 * Priority (highest first): model, status, context meter, speed, cost — those
 * are always rendered. Optional segments are added while they fit, in order:
 * elapsed time, uncommitted diff, branch, folder, total tokens, cache %, the
 * "used/limit" context detail. If there is spare room, the context meter
 * widens from 8 to 12 blocks.
 */

import { displayWidth, ICON_BRANCH, ICON_DIR, ICON_RATE, ICON_TIME, meter } from "./format.ts"

export type PlanStatus = "idle" | "busy" | "retry" | undefined

export type PlanInput = {
  /** Columns available for the bar (terminal width minus padding). */
  cols: number
  /** Model label, e.g. "GPT-5/codex"; empty string when unknown. */
  name: string
  status: PlanStatus
  /** Pre-rendered context percent, e.g. " 62%". */
  ctxPctText: string
  /** The raw percent the meter fills to; absent until a context limit is known. */
  ctxPct?: number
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

/** The visible flex children, in render order, exactly as tui.tsx draws them.
 *  The `flexGrow` spacer is not a text child; its gap is counted by `lineWidth`. */
export function plannedChildren(input: PlanInput, plan: PlanResult): string[] {
  const kids: string[] = []
  if (input.name) kids.push(`[${input.name}]`)
  if (input.status === "busy") kids.push("●")
  else if (input.status === "retry") kids.push("● retry")
  if (plan.dir && input.dirName) kids.push(`${ICON_DIR} ${input.dirName}`)
  if (plan.branch && input.branchName) kids.push(`${ICON_BRANCH} ${input.branchName}`)
  const pct = `${meter(input.ctxPct ?? 0, plan.meterWidth)} ${input.ctxPctText}`
  kids.push(plan.limit && input.ctxLimitText ? `${pct} ${input.ctxLimitText}` : pct)
  kids.push(`${ICON_RATE} ${input.rateShown}`)
  if (plan.diff && input.diffText) kids.push(input.diffText)
  if (plan.tokens) kids.push(`${input.tokensText} tok`)
  if (plan.cache) kids.push(`cache ${input.cachePctText}`)
  if (plan.time) kids.push(`${ICON_TIME} ${input.elapsed}`)
  kids.push(input.spent)
  return kids
}

/**
 * Columns the planned line really occupies: every child's cells plus one
 * flex gap per child — the always-present spacer child supplies the gap that
 * closes the row, so the number of gaps equals the number of children.
 */
export function lineWidth(input: PlanInput, plan: PlanResult): number {
  const kids = plannedChildren(input, plan)
  return kids.reduce((used, kid) => used + displayWidth(kid) + 1, 0)
}

export function planSegments(input: PlanInput): PlanResult {
  const cols = Math.max(0, input.cols)

  let meterWidth = 8
  // Sum of child cells plus one gap per child (the spacer closes the row).
  let used = 0
  const add = (child: string) => {
    used += displayWidth(child) + 1
  }

  // Always-on segments.
  if (input.name) add(`[${input.name}]`)
  if (input.status === "busy") add("●")
  else if (input.status === "retry") add("● retry")
  add(`${meter(input.ctxPct ?? 0, meterWidth)} ${input.ctxPctText}`)
  add(`${ICON_RATE} ${input.rateShown}`)
  add(input.spent)

  const out: PlanResult = { dir: false, branch: false, diff: false, time: false, tokens: false, cache: false, limit: false, meterWidth: 8 }
  const take = (child: string, key: keyof Omit<PlanResult, "meterWidth">) => {
    if (used + displayWidth(child) + 1 > cols) return false
    used += displayWidth(child) + 1
    out[key] = true
    return true
  }

  take(`${ICON_TIME} ${input.elapsed}`, "time")
  if (input.diffText) take(input.diffText, "diff")
  if (input.branchName) take(`${ICON_BRANCH} ${input.branchName}`, "branch")
  if (input.dirName) take(`${ICON_DIR} ${input.dirName}`, "dir")
  take(`${input.tokensText} tok`, "tokens")
  take(`cache ${input.cachePctText}`, "cache")
  // The used/limit detail renders inside the meter child: it pays cells, no gap.
  if (input.ctxLimitText && out.cache && used + displayWidth(` ${input.ctxLimitText}`) <= cols) {
    used += displayWidth(` ${input.ctxLimitText}`)
    out.limit = true
  }
  if (used + 4 <= cols) meterWidth = 12

  out.meterWidth = meterWidth
  return out
}
