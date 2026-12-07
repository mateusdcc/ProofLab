import type { Binder, CheckResult, Entry, Subgoal } from "./deck"

export function previewSubgoals(text: string): Subgoal[] {
  return text.split("\n").flatMap((row, index) => {
    const match = /^( *)to show \[([A-Za-z]\w*)\]:\s*(.+?)\.?\s*$/i.exec(row)
    const branch = /^( *)case (?:(zero)|successor as [A-Za-z]\w*,\s*\[[A-Za-z]\w*\]):\s*$/i.exec(row)
    if (branch && branch[1].length % 2 === 0) {
      return [{ line: index + 1, depth: branch[1].length / 2 + 1, label: branch[2] ? "Zero" : "Successor", target: "", case: true }]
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

export function inspectProof(entry: Entry, text: string, subgoals: Subgoal[], result: CheckResult | null, line: number, column: number) {
  const path = subgoalPath(text, subgoals, line)
  const selected = path.at(-1)
  const final = (result?.states ?? []).findLast((state) => state.phase === "final")
  const before = (result?.states ?? []).filter((state) => state.phase === "before")
  const current = selected?.line === line
    ? (selected.case ? before.find((state) => state.line === line)
      : before.find((state) => state.line > line && subgoalPath(text, [selected], state.line).length > 0)
        ?? before.filter((state) => state.line === line).at(1))
    : before.findLast((state) => state.line === line)
      ?? (selected ? before.findLast((state) => state.line > selected.line && state.line < line) : undefined)
      ?? before.find((state) => state.line > line)
      ?? final
  const goals = parseGoals(current?.text)
  const declared = [...entry.variables ?? [], ...entry.hypotheses ?? []]
  const lines = text.split("\n")
  const lastStep = lines.findLastIndex((row) => row.trim() && !row.trimStart().startsWith("--")) + 1
  const closed = result?.status === "verified"
    && (!current || line > lastStep || (line === lastStep && column > (lines[lastStep - 1]?.trimEnd().length ?? 0)))
  return { selected, current, goals, declared, closed }
}
