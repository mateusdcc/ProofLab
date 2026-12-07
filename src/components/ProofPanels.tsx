import { AlertCircle, AlertTriangle, Braces, Check, ChevronDown, ChevronRight, Circle, CircleDot, Clipboard, CodeXml, CornerDownRight, GitBranch, Info, PanelRightClose, Target, Terminal, X } from "lucide-react"
import { useState } from "react"
import { MathFormula } from "./MathFormula"
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/workspace"
import { readableMath, type Binder, type CheckResult, type Diagnostic, type Entry, type Subgoal } from "../deck"

export function previewSubgoals(text: string): Subgoal[] {
  return text.split("\n").flatMap((row, index) => {
    const match = /^( *)to show \[([A-Za-z]\w*)\]:\s*(.+?)\.?\s*$/i.exec(row)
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

type ProofViewProps = {
  entry: Entry
  text: string
  line: number
  column: number
  result: CheckResult | null
  subgoals: Subgoal[]
  checking: boolean
  reveal: (line: number) => void
  close: () => void
}

export function ProofView({ entry, text, line, column, result, subgoals, checking, reveal, close }: ProofViewProps) {
  const [tab, setTab] = useState("state")
  const [copied, setCopied] = useState(false)
  const [contextOpen, setContextOpen] = useState(true)
  const [outlineOpen, setOutlineOpen] = useState(true)
  const path = subgoalPath(text, subgoals, line)
  const selected = path.at(-1)
  const final = (result?.states ?? []).findLast((state) => state.phase === "final")
  const before = (result?.states ?? []).filter((state) => state.phase === "before")
  const current = selected?.line === line
    ? before.find((state) => state.line > line && subgoalPath(text, [selected], state.line).length > 0)
      ?? before.filter((state) => state.line === line).slice(1).at(0)
    : before.findLast((state) => state.line === line)
      ?? (selected ? before.findLast((state) => state.line > selected.line && state.line < line) : undefined)
      ?? before.find((state) => state.line > line)
      ?? final
  const goals = parseGoals(current?.text)
  const activeGoal = goals[0]
  const target = activeGoal?.target ?? selected?.target ?? entry.goal
  const context = activeGoal?.context ?? [...entry.variables ?? [], ...entry.hypotheses ?? []]
  const lines = text.split("\n")
  const lastStep = lines.findLastIndex((row) => row.trim() && !row.trimStart().startsWith("--")) + 1
  const closed = result?.status === "verified"
    && (!current || line > lastStep || (line === lastStep && column > (lines[lastStep - 1]?.trimEnd().length ?? 0)))
  const isDefinition = entry.kind === "definition"

  async function copyLean() {
    if (!result?.lean) return
    try {
      await navigator.clipboard.writeText(result.lean)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      setCopied(false)
    }
  }

  return <aside className="proof-pane" aria-label="Lean proof viewer">
    <div className="panel-heading"><span><Target size={15} /> Lean Infoview</span><Button className="icon-button" title="Hide proof viewer" aria-label="Hide proof viewer" onClick={close}><PanelRightClose size={15} /></Button></div>
    <Tabs value={tab} onValueChange={setTab} className="proof-tabs">
      <TabsList className="proof-tab-list" aria-label="Infoview tabs">
        <TabsTrigger value="state"><CircleDot size={14} /> Goals</TabsTrigger>
        <TabsTrigger value="lean"><CodeXml size={15} /> Generated Lean</TabsTrigger>
      </TabsList>
      <TabsContent value="state" className="proof-scroll">
        <div className="viewer-state">
          <div className="viewer-status">
            <span className={`status-dot ${checking ? "busy" : result?.status === "verified" || result?.status === "definition" ? "done" : result?.status === "error" ? "error" : "open"}`} />
            {checking ? "Checking with Lean" : result?.status === "verified" ? "Proof verified" : result?.status === "definition" ? "Definition checked" : result?.status === "error" ? "Proof has errors" : result?.status === "unavailable" ? "Lean unavailable" : result?.status === "open" ? "Open goals" : "Ready to check"}
          </div>
          {result?.translated ? <div className="translation-note">{result.translated} translated {result.translated === 1 ? "step" : "steps"}</div> : null}
          {!isDefinition && !closed && <>
            <button className="section-toggle" onClick={() => setContextOpen(!contextOpen)} aria-expanded={contextOpen}>
              {contextOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Local context
            </button>
            {contextOpen && <div className="context-list">
              {context.length ? context.map((item, index) => <div className="context-row" key={`${index}-${item.id}`}>
                <code className={entry.hypotheses?.some((hypothesis) => hypothesis.id === item.id) || item.id.startsWith("S") ? "context-reference" : ""}>{item.id}</code>
                <span>:</span><code>{readableMath(item.type)}</code>
              </div>) : <span className="context-empty">No local assumptions</span>}
            </div>}
            <div className="target-card">
              <div><span><Target size={13} /> {result?.status === "verified" && current ? `Before line ${current.line}` : "Target"}</span>{selected && <code>{selected.label}</code>}</div>
              <strong><MathFormula text={`⊢ ${target ?? ""}`} /></strong>
            </div>
            {goals.slice(1).map((goal, index) => <div className="target-card secondary-target" key={index}>
              <div><span><Target size={13} /> {goal.name || `Goal ${index + 2}`}</span></div>
              <strong><MathFormula text={`⊢ ${goal.target}`} /></strong>
              {goal.context.length > 0 && <div className="secondary-context">{goal.context.map((item) =>
                <code key={item.id}>{item.id} : {readableMath(item.type)}</code>)}</div>}
            </div>)}
          </>}
          {closed && <div className="viewer-empty"><Check size={18} /> No remaining goals.</div>}
          {isDefinition && <div className="target-card">
            <div><span><Braces size={13} /> Definition</span></div><strong><MathFormula text={entry.value ?? ""} /></strong>
          </div>}
        </div>
        {!isDefinition && <div className="viewer-outline">
          <button className="section-toggle" onClick={() => setOutlineOpen(!outlineOpen)} aria-expanded={outlineOpen}>
            {outlineOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Proof outline
          </button>
          {outlineOpen && <div className="outline-tree">
            <button className="outline-root" onClick={() => reveal(1)}>{result?.status === "verified" ? <Check size={14} className="done-text" /> : <Circle size={12} />}<span>{readableMath(entry.goal ?? "")}</span></button>
            {subgoals.map((goal) => <button key={goal.line} className={selected?.line === goal.line ? "active" : ""} style={{ paddingLeft: 13 + (goal.depth - 1) * 13 }} onClick={() => reveal(goal.line)}>
              <CornerDownRight size={13} /><code>{goal.label}</code><span>{readableMath(goal.target)}</span>
            </button>)}
          </div>}
        </div>}
      </TabsContent>
      <TabsContent value="lean" className="proof-scroll lean-output">
        <div className="lean-output-heading"><span><CodeXml size={14} /> Lean 4</span>
          <Button className="icon-button copy-button" title="Copy generated Lean" aria-label="Copy generated Lean" disabled={!result?.lean} onClick={() => void copyLean()}>
            {copied ? <Check size={14} /> : <Clipboard size={14} />}
          </Button>
        </div>
        <pre>{result?.lean || (checking ? "Generating Lean…" : "Check the proof to see its Lean source.")}</pre>
      </TabsContent>
    </Tabs>
  </aside>
}

export function Problems({ diagnostics, checking, open, onToggle, reveal }: {
  diagnostics: Diagnostic[]; checking: boolean; open: boolean; onToggle: () => void; reveal: (line: number) => void
}) {
  return <section className={`problems ${open ? "expanded" : ""}`} aria-label="Proof diagnostics">
    <div className="problems-bar">
      <button className="problems-tab" onClick={onToggle} aria-expanded={open}><Terminal size={14} /> Problems {diagnostics.length ? <span>{diagnostics.length}</span> : null}</button>
      <div className="problems-controls">{open
        ? <Button title="Hide problems" aria-label="Hide problems" className="icon-button" onClick={onToggle}><X size={15} /></Button>
        : <Button title="Show problems" aria-label="Show problems" className="icon-button" onClick={onToggle}><ChevronRight className="rotate-up" size={15} /></Button>}</div>
    </div>
    {open && <div className="problems-content" aria-live="polite">
      {diagnostics.length ? diagnostics.map((diagnostic, index) => {
        const Icon = diagnostic.severity === "error" ? AlertCircle : diagnostic.severity === "warning" ? AlertTriangle : Info
        return <button className={`diagnostic ${diagnostic.severity}`} onClick={() => reveal(diagnostic.line)} key={`${index}-${diagnostic.line}`}>
          <Icon size={15} /><span>{diagnostic.message}</span><code>{diagnostic.source} · Ln {diagnostic.line}</code>
        </button>
      }) : <div className="no-problems"><GitBranch size={14} /> {checking ? "Checking proof steps…" : "No problems to display."}</div>}
    </div>}
  </section>
}
