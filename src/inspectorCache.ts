import type { CheckResult } from "./deck"
import type { inspectProof } from "./proofState"

export type GoalTrace = { source: string; result: CheckResult; previous?: ReturnType<typeof inspectProof> }
export type InspectorSnapshot = {
  source: string
  result: CheckResult | null
  goalTrace: GoalTrace | null
  cursor: { line: number; column: number }
  inspected: { line: number; column: number }
  scopeTrace: GoalTrace | null
  tab: string
}

function snapshotSize(snapshot: InspectorSnapshot) {
  let size = snapshot.source.length * 2
  const results = new Set([snapshot.result, snapshot.goalTrace?.result, snapshot.scopeTrace?.result])
  for (const result of results) {
    if (!result) continue
    size += result.lean.length * 2
    for (const { text } of result.states) size += 64 + text.length * 2
    for (const { message } of result.diagnostics) size += 64 + message.length * 2
    for (const { target, label } of result.subgoals) size += 96 + (target.length + label.length) * 2
    for (const step of result.steps) {
      size += 160 + (step.tactic.length + step.before.length) * 2
      for (const lines of [step.after, step.rewrites, step.goal_shapes ?? []]) {
        for (const line of lines) size += 32 + line.length * 2
      }
      for (const { rule, expression } of step.reductions) size += 64 + (rule.length + expression.length) * 2
    }
  }
  for (const trace of new Set([snapshot.goalTrace, snapshot.scopeTrace])) {
    if (!trace) continue
    size += trace.source.length * 2
    size += (trace.previous?.current?.text.length ?? 0) * 2
    for (const goal of trace.previous?.goals ?? []) {
      size += 64 + goal.target.length * 2
      for (const { id, type } of goal.context) size += 64 + (id.length + type.length) * 2
    }
  }
  return size
}

export class InspectorCache {
  private entries = new Map<string, { snapshot: InspectorSnapshot; size: number }>()
  private size = 0

  keys() { return this.entries.keys() }
  peek(key: string) { return this.entries.get(key)?.snapshot }

  get(key: string) {
    const entry = this.entries.get(key)
    if (!entry) return
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.snapshot
  }

  delete(key: string) {
    const entry = this.entries.get(key)
    if (!entry) return
    this.size -= entry.size
    this.entries.delete(key)
  }

  set(key: string, snapshot: InspectorSnapshot) {
    const size = snapshotSize(snapshot)
    const budget = 8 * 1024 * 1024
    this.delete(key)
    if (size > budget) return
    this.entries.set(key, { snapshot, size })
    this.size += size
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= 24 && this.size <= budget) break
      this.delete(oldest)
    }
  }
}
