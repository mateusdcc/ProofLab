import type { Binder, CheckResult, Entry, Subgoal } from "./deck"

export function proofBeforeLine(text: string, line: number) {
  return text.split("\n").slice(0, line - 1).join("\n")
}

export function finishedLine(text: string, line: number, column: number) {
  const row = text.split("\n")[line - 1]?.trimEnd() ?? ""
  if (column <= row.length || row.trimStart().startsWith("--")) return undefined
  if (row.endsWith(":") && /^\s*case\s/i.test(row)) return "header"
  if (!row.endsWith(".")) return undefined
  return /^\s*to show\s/i.test(row) ? "header" : "step"
}

export const proofCaseHeader = /^( *)case (zero|successor as [A-Za-z]\w*,\s*\[[A-Za-z]\w*\]|(?:left|right)(?: as \[[A-Za-z]\w*\])?|forward|backward):\s*$/i

export function previewSubgoals(text: string): Subgoal[] {
  return text.split("\n").flatMap((row, index) => {
    const match = /^( *)to show \[([A-Za-z]\w*)\]:\s*(.+?)\.?\s*$/i.exec(row)
    const branch = proofCaseHeader.exec(row)
    if (branch && branch[1].length % 2 === 0) {
      const name = branch[2].split(" ")[0].toLowerCase()
      const label = name[0].toUpperCase() + name.slice(1)
      return [{ line: index + 1, depth: branch[1].length / 2 + 1, label, target: "", case: true }]
    }
    if (!match || match[1].length % 2 !== 0) return []
    return [{ line: index + 1, depth: match[1].length / 2 + 1, label: match[2], target: match[3] }]
  })
}

export function subgoalPath(text: string, subgoals: Subgoal[], cursor: number) {
  const lines = text.split("\n")
  return subgoals.filter((goal) => goal.line <= cursor && lines.slice(goal.line, cursor).every((line, index) => {
    return (line.trim() === "" && index < cursor - goal.line - 1) || (line.match(/^ */)?.[0].length ?? 0) >= goal.depth * 2
  }))
}

type ScopeCheck = { source: string; result: CheckResult }

export function checkedSubgoals(text: string, ...checks: (ScopeCheck | null)[]): Subgoal[] {
  const lines = text.split("\n")
  return previewSubgoals(text).map((goal) => {
    let end = goal.line
    while (end < lines.length && (!lines[end].trim() || lines[end].trimStart().startsWith("--")
      || (lines[end].match(/^ */)?.[0].length ?? 0) >= goal.depth * 2)) end++
    const throughScope = lines.slice(0, end).join("\n").trimEnd()
    let target = goal.target
    for (const check of checks) {
      const checked = check?.result.subgoals.find((item) => item.line === goal.line && item.label === goal.label)
      if (!check || !checked) continue
      const header = lines.slice(0, goal.line).join("\n").trimEnd()
      if (proofBeforeLine(check.source, goal.line + 1).trimEnd() !== header) continue
      target = checked.target || target
      if (checked.closed != null && checked.end_line != null
        && proofBeforeLine(check.source, checked.end_line + 1).trimEnd() === throughScope) {
        return { ...goal, target, closed: checked.closed }
      }
    }
    return { ...goal, target }
  })
}

function parseGoals(trace: string | undefined) {
  if (!trace) return []
  return trace.split(/\n\n(?=case |(?=[\p{L}_].* : ))/u).flatMap((part) => {
    const rows = part.split("\n")
    const turnstile = rows.findIndex((row) => row.startsWith("⊢"))
    if (turnstile < 0) return []
    const context = rows.slice(0, turnstile).flatMap((row): Binder[] => {
      const separator = row.indexOf(" : ")
      if (separator < 0) return []
      const ids = row.slice(0, separator).trim().split(/\s+/)
      return ids.filter((id) => !id.startsWith("prooflab_internal")).map((id) => ({ id, type: row.slice(separator + 3) }))
    })
    return [{
      name: rows[0].startsWith("case ") ? rows[0].slice(5) : undefined,
      context,
      target: rows.slice(turnstile).join("\n").replace(/^⊢\s*/, ""),
    }]
  })
}

export function beforeStepGoals(text: string, ...checks: (ScopeCheck | null)[]) {
  const rows = text.split("\n")
  const targets = new Map<number, string[]>()
  for (const check of checks) {
    if (!check) continue
    const checkedRows = check.source.split("\n")
    let matching = 0
    while (matching < rows.length && rows[matching] === checkedRows[matching]) matching++
    const lastReliableLine = check.result.diagnostics.reduce(
      (last, item) => item.severity === "error" ? Math.min(last, item.line) : last, matching)
    for (const state of check.result.states) {
      if (state.phase !== "before" || state.line > lastReliableLine || targets.has(state.line)) continue
      const row = rows[state.line - 1].trimStart()
      if (!row || row.startsWith("--")) continue
      const goals = parseGoals(state.text).map((goal) => goal.target)
      if (goals.length) targets.set(state.line, goals)
    }
  }
  return targets
}

export function inspectProof(entry: Entry, text: string, subgoals: Subgoal[], result: CheckResult | null, line: number, afterStep = false) {
  const selected = subgoalPath(text, subgoals, line).at(-1)
  const depth = (selected?.depth ?? 0) + 1
  const states = (result?.states ?? []).filter((state) => state.depth === depth
    && (!selected || subgoalPath(text, [selected], state.line).length > 0))
  const terminal = states.findLast((state) =>
    state.phase === (selected ? "subgoal" : "final") && state.line >= (selected?.line ?? 1))
  const before = states.filter((state) => state.phase === "before")
  const current = selected?.line === line
    ? before.find((state) => state.line === line || (state.line > line && subgoalPath(text, [selected], state.line).length > 0))
    : before.findLast((state) => state.line === line)
      ?? before.find((state) => state.line > line && (!selected || subgoalPath(text, [selected], state.line).length > 0))
      ?? terminal
  const step = afterStep ? result?.steps?.find((item) => item.line === line) : undefined
  const goals = step ? step.after.flatMap(parseGoals) : parseGoals(current?.text)
  const declared = [...entry.variables ?? [], ...entry.hypotheses ?? []]
  const closed = step ? step.after.length === 0
    : (selected ? selected.closed === true : result?.status === "verified") && !current
  return { selected, current, goals, declared, closed, after: step?.line, shape: step?.goal_shapes?.[0] }
}

export function openCases(source: string, line: number, goals: ReturnType<typeof inspectProof>["goals"]) {
  const rows = source.split("\n")
  const indent = rows[line - 1]?.match(/^ */)?.[0].length ?? 0
  const branch = rows.slice(0, line).findLastIndex((row) => {
    const text = row.trimStart()
    return row.length - text.length === indent && /^(?:split\.|cases on .*\.|induct on .*\.)\s*$/i.test(text)
  })
  if (branch < 0) return []
  const split = rows[branch].trim().toLowerCase() === "split."
  const induction = /^\s*induct on /i.test(rows[branch])
  const labels: Record<string, string> = split
    ? { left: "left", right: "right", mp: "forward", mpr: "backward" }
    : induction ? { zero: "zero", succ: "successor" } : { inl: "left", inr: "right" }
  return goals.flatMap((goal) => {
    const tag = goal.name?.split(".").at(-1)
    const name = tag && Object.hasOwn(labels, tag) ? labels[tag] : undefined
    if (!name) return []
    const header = rows.findIndex((row, index) => index > branch && row.length - row.trimStart().length === indent
      && row.trim().match(proofCaseHeader)?.[2]?.split(" ")[0].toLowerCase() === name)
    const fresh = (base: string) => {
      let suffix = 1
      let candidate = base
      while (goal.context.some((binder) => binder.id === candidate)) candidate = base + ++suffix
      return candidate
    }
    const bind = name === "successor" ? ` as ${fresh("k")}, [${fresh("IH")}]`
      : split || induction ? "" : ` as [${fresh(name === "left" ? "hLeft" : "hRight")}]`
    return [{ ...goal, name, line: header < 0 ? undefined : header + 1, syntax: "Case " + name + bind + ":" }]
  })
}
