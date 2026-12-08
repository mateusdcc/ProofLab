import { AlertCircle, AlertTriangle, Check, ChevronRight, Clipboard, CodeXml, CornerDownRight, GitBranch, Info, PanelRightClose, Search, Terminal, X } from "lucide-react"
import { useLayoutEffect, useMemo, useState, type RefObject } from "react"
import { MathFormula } from "./MathFormula"
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/workspace"
import type { Binder, CheckResult, Deck, Diagnostic, Entry, StepTrace, Subgoal } from "../deck"
import type { inspectProof, openCases } from "../proofState"
import { bindingReference } from "../proofSymbols"
import type { ReferenceDoc } from "../proofReference"
import { InspectorCatalog } from "./InspectorCatalog"
import { SemanticSearch } from "./SemanticSearch"
import { objectName, objectOf, proofObjects, type ObjectName } from "../proofObjects"
import type { MathNotation } from "../leanNotation"

type ProofViewProps = {
  deck: Deck
  entry: Entry
  inspection: ReturnType<typeof inspectProof>
  result: CheckResult | null
  lean: string
  wrapTargets: boolean
  notation: MathNotation
  step?: StepTrace
  tab: string
  pane: RefObject<HTMLElement | null>
  scrollTop: number
  onTabChange: (tab: string) => void
  subgoals: Subgoal[]
  availableCases: ReturnType<typeof openCases>
  verified: readonly string[]
  checking: boolean
  reveal: (line: number) => void
  openDoc: (doc: ReferenceDoc) => void
  hoverDoc?: ReferenceDoc
  hoverSymbol?: string
  searchQuery: string
  setSearchQuery: (query: string) => void
  openSearch: (query: string) => void
  openSearchHelp: () => void
  close: () => void
}

export function inspectorScrollContainer(pane: HTMLElement | null) {
  const panel = pane?.querySelector<HTMLElement>('[role="tabpanel"][data-state="active"]')
  return panel?.querySelector<HTMLElement>(".inspector-catalog-list") ?? panel
}

function ContextList({ context, notation, open, inspect }: {
  context: Binder[]; notation: MathNotation; open: (binder: Binder) => void; inspect: (binder?: Binder) => void
}) {
  if (!context.length) return <p className="inspector-empty">No local bindings.</p>
  return <div className="inspector-context-list">{context.map((binder) => <button className="inspector-binding" key={binder.id}
    onClick={() => open(binder)} onPointerEnter={() => inspect(binder)} onPointerLeave={() => inspect()}
    onFocus={() => inspect(binder)} onBlur={() => inspect()} title={"Open documentation for " + binder.id}>
    <code>{binder.id}</code><span>:</span><MathFormula text={binder.type} notation={notation} wrap />
  </button>)}</div>
}

function StepTracePanel({ step }: { step: StepTrace }) {
  return <details className="inspector-disclosure lean-step">
    <summary><ChevronRight size={14} /> Step trace <small>Ln {step.line}</small></summary>
    <div className="lean-step-body">
      <div><h3>Before</h3><pre>{step.before}</pre></div>
      <div><h3>Lean tactic</h3><pre>{step.tactic}</pre></div>
      {step.reductions.length > 0 && <div><h3>Reduction replay</h3>
        <ol>{step.reductions.map((reduction, index) => <li key={index}>
          <span>{reduction.rule}</span><pre>{reduction.expression}</pre>
        </li>)}</ol>
      </div>}
      {step.rewrites.length > 0 && <div><h3>Simplifier rewrites</h3>
        <ol>{step.rewrites.map((rewrite, index) => <li key={index}><pre>{rewrite}</pre></li>)}</ol>
      </div>}
      <div><h3>After</h3>
        {step.after.length ? <pre>{step.after.join("\n\n")}</pre> : <p>No remaining goals.</p>}
      </div>
    </div>
  </details>
}

export function ProofView({ deck, entry, inspection, result, lean, wrapTargets, notation, step, tab, pane, scrollTop, onTabChange, subgoals, availableCases, verified, checking, reveal, openDoc, hoverDoc, hoverSymbol, searchQuery, setSearchQuery, openSearch, openSearchHelp, close }: ProofViewProps) {
  const [copied, setCopied] = useState(false)
  const [hovered, setHovered] = useState<{ title: string; type: string; object?: ObjectName }>()
  useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const container = inspectorScrollContainer(pane.current)
      if (container) container.scrollTop = scrollTop
    })
    return () => window.cancelAnimationFrame(frame)
  }, [deck.key, entry.id, tab, pane, scrollTop])

  const { selected, current, goals, declared, closed, after } = inspection
  const scopeSolved = closed && selected?.closed === true
  const activeGoal = goals[0]
  const context = closed ? declared : activeGoal?.context ?? declared
  const target = activeGoal?.target ?? selected?.target ?? entry.goal
  const isDefinition = entry.kind === "definition"
  const goal = isDefinition || closed ? "" : target ?? ""
  const bindings = useMemo(() => new Set(context.map((binder) => binder.id)), [context])
  const goalObject = objectOf(goal, inspection.shape)
  const inspectedDoc = hoverDoc && { title: hoverDoc.title,
    type: hoverDoc.formula?.text ?? hoverDoc.signature ?? hoverDoc.transitions?.[0] ?? hoverDoc.kind,
    object: hoverDoc.kind === "Variable" ? undefined : objectOf(hoverDoc.formula?.text ?? "") }
  const type = hovered ?? inspectedDoc ?? formulaType(hoverSymbol) ?? (goalObject ? { title: proofObjects[goalObject].label, type: "Prop", object: goalObject } : undefined)

  function binderType(binder: Binder) {
    const isValue = (entry.variables?.some((variable) => variable.id === binder.id)
      || /^(?:Nat|Int|Rat|Real|ℕ|ℤ|ℚ|ℝ)$/.test(binder.type)
      || context.some((local) => local.id === binder.type && /^Type/.test(local.type)))
    const shape = objectOf(binder.type)
    return { title: binder.id, type: binder.type, object: isValue && shape === "atomized" ? undefined : shape }
  }

  function inspectBinder(binder?: Binder) {
    setHovered(binder ? binderType(binder) : undefined)
  }

  function formulaType(label?: string) {
    if (!label) return undefined
    const local = context.find((binder) => binder.id === label) ?? declared.find((binder) => binder.id === label)
    if (local) return binderType(local)
    const glyph = label.match(/\(([^()]*)\)$/)?.[1] ?? label
    const object = objectName(glyph)
    if (object && object !== "any") return { title: proofObjects[object].label, type: proofObjects[object].lean, object }
    if (label.startsWith("prooflab_")) {
      const name = label.split(" ")[0]
      const declaration = deck.entries.find((candidate) => `prooflab_${candidate.id}` === name)
      return declaration?.signature ? { title: name, type: declaration.signature, object: undefined } : undefined
    }
    return undefined
  }
  const status = scopeSolved ? (selected?.case ? "Case solved" : "Subgoal solved")
    : checking && !after ? "Checking with Lean"
    : result?.status === "verified" ? "Proof verified"
      : result?.status === "definition" ? "Definition checked"
        : result?.status === "error" ? "Proof has errors"
          : result?.status === "unavailable" ? "Lean unavailable"
            : result?.status === "open" ? "Open goals" : "Ready to check"

  function openBinding(binder: Binder) { openDoc(bindingReference(deck.key, entry, binder, subgoals)) }

  async function copyLean() {
    if (!lean) return
    try {
      await navigator.clipboard.writeText(lean)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1200)
    } catch {
      setCopied(false)
    }
  }

  return <aside ref={pane} className="proof-pane" aria-label="Lean proof viewer">
    <div className="panel-heading">
      <span>Inspector</span>
      <Button className="icon-button" title="Hide inspector" aria-label="Hide proof viewer" onClick={close}><PanelRightClose size={15} /></Button>
    </div>
    <div className="inspector-type" title={type && `${type.title} : ${type.type}`}>
      {type && <><span>{type.title}</span><MathFormula text={type.type} notation={notation} />
        {type.object && <Button className="icon-button" title={`Search ${type.object}`} aria-label={`Search ${type.object}`}
          onClick={() => openSearch(`${type.object} relates to any`)}><Search size={13} /></Button>}</>}
    </div>
    <Tabs value={tab} onValueChange={onTabChange} className="proof-tabs">
      <TabsList className="proof-tab-list" aria-label="Inspector views">
        <TabsTrigger value="state">Goals</TabsTrigger>
        <TabsTrigger value="symbols">Symbols</TabsTrigger>
        <TabsTrigger value="search">Search</TabsTrigger>
        <TabsTrigger value="propositions">Propositions</TabsTrigger>
        <TabsTrigger value="lean" title="Generated Lean" aria-label="Generated Lean">Lean</TabsTrigger>
      </TabsList>
      <TabsContent value="state" className="proof-scroll inspector-goals">
        <div className="inspector-statusline">
          <div className="viewer-status">
            <span className={"status-dot " + (scopeSolved || result?.status === "verified" || result?.status === "definition" ? "done" : checking && !after ? "busy" : result?.status === "error" ? "error" : "open")} />
            {status}
          </div>
          {(after ?? current?.line) && !isDefinition && <code>Ln {after ?? current?.line}</code>}
        </div>
        {!!result?.translated && <div className="translation-note">{result.translated} translated {result.translated === 1 ? "step" : "steps"}</div>}
        {isDefinition && <section className="inspector-target">
          <h3>Definition</h3><MathFormula text={entry.value ?? ""} notation={notation} wrap={wrapTargets} />
        </section>}
        {closed && <div className="viewer-empty"><Check size={16} /> {selected ? "No goals remain at this point in " + selected.label + "." : "No remaining goals."}</div>}
        {!isDefinition && !closed && <>
          <section className="inspector-target">
            <h3>{after ? "After line " + after : result?.status === "verified" && current ? "Before line " + current.line : "Target"}{selected && <code>{selected.label}</code>}</h3>
            <MathFormula text={"⊢ " + (target ?? "")} notation={notation} wrap={wrapTargets} bindings={bindings} onInspect={(label) => setHovered(formulaType(label))} />
          </section>
          <details className="inspector-disclosure" open>
            <summary><ChevronRight size={14} /> Local context <small>{context.length}</small></summary>
            <ContextList context={context} notation={notation} open={openBinding} inspect={inspectBinder} />
          </details>
          {availableCases.some((branch) => !branch.line) && <details className="inspector-disclosure" open>
            <summary><ChevronRight size={14} /> Open cases <small>{availableCases.filter((branch) => !branch.line).length}</small></summary>
            <div className="inspector-other-goals">{availableCases.filter((branch) => !branch.line).map((branch) => <section key={branch.syntax}>
              <h3><code>{branch.syntax}</code></h3>
              <MathFormula text={"⊢ " + branch.target} notation={notation} wrap={wrapTargets} />
            </section>)}</div>
          </details>}
          {goals.length > 1 && !availableCases.length && <details className="inspector-disclosure">
            <summary><ChevronRight size={14} /> Other goals <small>{goals.length - 1}</small></summary>
            <div className="inspector-other-goals">{goals.slice(1).map((goal, index) => <section key={index}>
              <h3>{goal.name || "Goal " + (index + 2)}</h3>
              <MathFormula text={"⊢ " + goal.target} notation={notation} wrap={wrapTargets} />
              {(goal.context.length !== context.length || goal.context.some((binding, i) => binding.id !== context[i]?.id || binding.type !== context[i]?.type)) && <ContextList context={goal.context} notation={notation} open={openBinding} inspect={inspectBinder} />}
            </section>)}</div>
          </details>}
        </>}
        {step && <StepTracePanel step={step} />}
        {!isDefinition && subgoals.length > 0 && <details className="inspector-disclosure" open>
          <summary><ChevronRight size={14} /> Proof outline <small>{subgoals.filter((goal) => goal.closed).length} / {subgoals.length} solved</small></summary>
          <div className="outline-tree">
            {subgoals.map((goal) => <button key={goal.line} className={selected?.line === goal.line && selected.label === goal.label ? "active" : ""}
              style={{ paddingLeft: 9 + (goal.depth - 1) * 13 }} onClick={() => reveal(goal.line)}>
              {goal.closed ? <Check size={13} className="done-text" /> : <CornerDownRight size={13} />}
              <code>{goal.label}</code><span className={goal.closed ? "done-text" : ""}>{goal.closed ? "Solved" : goal.closed === false ? "Open" : "Unchecked"}</span>
            </button>)}
          </div>
        </details>}
      </TabsContent>
      <TabsContent value="search" className="proof-scroll inspector-index">
        <SemanticSearch query={searchQuery} updateQuery={setSearchQuery} goal={goal} shape={inspection.shape}
          {...{ context, deck, entry, verified, notation, openDoc }} openHelp={openSearchHelp} />
      </TabsContent>
      {(["symbols", "propositions"] as const).map((mode) => <TabsContent value={mode} className="proof-scroll inspector-index" key={mode}>
        <InspectorCatalog {...{ mode, deck, active: entry, subgoals, context, verified, openDoc }} />
      </TabsContent>)}
      <TabsContent value="lean" className="proof-scroll lean-output">
        <div className="lean-output-heading"><span><CodeXml size={14} /> Generated Lean</span>
          <Button className="icon-button copy-button" title="Copy generated Lean" aria-label="Copy generated Lean" disabled={!lean} onClick={() => void copyLean()}>
            {copied ? <Check size={14} /> : <Clipboard size={14} />}
          </Button>
        </div>
        <pre>{lean || (checking ? "Generating Lean…" : "Check the proof to see its Lean source.")}</pre>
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
