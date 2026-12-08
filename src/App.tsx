import { Fragment, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react"
import { isTauri, invoke } from "@tauri-apps/api/core"
import { open } from "@tauri-apps/plugin-dialog"
import {
  ArrowDown, ArrowRight, BookOpen, Braces, Check, CircleCheck, ChevronDown, ChevronRight, CircleAlert, CircleHelp,
  FolderOpen, Layers3, ListTree, Moon, PanelLeft, Play, Search, Settings2, Sparkles, Sun, Target, X,
} from "lucide-react"
import { checkProof, completeArguments, naturalNumbersDeck, openDeckSource, previousFoundationsKey, starterDeck, stored, type CheckResult, type Deck, type Entry, type Proofs } from "./deck"
import { MathFormula } from "./components/MathFormula"
import ProofEditor, { type EditorApi } from "./components/ProofEditor"
import { inspectorScrollContainer, Problems, ProofView } from "./components/ProofPanels"
import { beforeStepGoals, checkedSubgoals, finishedLine, inspectProof, proofBeforeLine, subgoalPath } from "./proofState"
import { deckNotation } from "./leanNotation"
import { bindingReference, entryReference, unknownReference } from "./proofSymbols"
import { referenceGroups, referenceTopics, type ReferenceDoc } from "./proofReference"
import { DocumentationPages, WorkbenchTabs } from "./components/DocumentationTabs"
import { ReferenceArticle } from "./components/ReferenceDoc"
import { SettingsPanel } from "./components/SettingsPanel"
import { useDisplaySettings } from "./settings"
import { layoutFields, resolvedLayout, themeNames, themeLayouts } from "./themes"
import { Button, CommandDialog, CommandGroup, CommandItem, Tabs } from "./components/ui/workspace"

type Palette = "commands" | "symbols" | "themes" | "language" | "docs" | null
type Session = { proofs: Proofs; verified: string[]; active?: string }
type GoalTrace = { source: string; result: CheckResult; previous?: ReturnType<typeof inspectProof> }
type InspectorSnapshot = {
  source: string
  result: CheckResult | null
  goalTrace: GoalTrace | null
  cursor: { line: number; column: number }
  inspected: { line: number; column: number }
  scopeTrace: GoalTrace | null
  tab: string
}

const blankSession: Session = { proofs: {}, verified: [] }
const noDiagnostics: CheckResult["diagnostics"] = []
const native = isTauri()
const mac = /Mac/.test(navigator.platform)
const mod = mac ? "⌘" : "Ctrl"
const sampleId = "linear_equation"

function initialDeck() {
  const saved = stored<{ source: string; filename: string; bundled?: string } | null>("prooflab.deck", null)
  if (saved?.bundled === naturalNumbersDeck.key) return naturalNumbersDeck
  try {
    return saved ? openDeckSource(saved.source, saved.filename) : starterDeck
  } catch {
    return starterDeck
  }
}

function getSession(deck: Deck) {
  const current = stored<Session | null>(`prooflab.session.${deck.key}`, null)
  if (current) return current
  return deck.key === starterDeck.key ? stored(`prooflab.session.${previousFoundationsKey}`, blankSession) : blankSession
}

function initialEntry(deck: Deck, session: Session) {
  return deck.entries.find((entry) => entry.id === session.active)
    ?? (deck.key === starterDeck.key ? deck.entries.find((entry) => entry.id === sampleId) : deck.entries[0])
    ?? deck.entries[0]
}

function proofSource(entry: Entry, session: Session) {
  return (Object.hasOwn(session.proofs, entry.id) ? session.proofs[entry.id] : entry.proof) ?? ""
}

function initialCursor(deck: Deck, entry: Entry, source: string) {
  const line = entry.id === sampleId && deck.key === starterDeck.key && source === entry.proof ? 6 : 1
  const indent = source.split("\n")[line - 1]?.match(/^ */)?.[0].length ?? 0
  return { line, column: indent + 1 }
}

function inspectorKey(deck: Deck, entry: Entry) {
  return `${deck.key}:${entry.id}`
}

function useLocalSave(key: string, value: unknown) {
  const [error, setError] = useState(false)
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value))
      setError(false)
    } catch {
      setError(true)
    }
  }, [key, value])
  return error
}

function ProofGuide({ text, expanded }: { text: string; expanded: boolean }) {
  return <details className="proof-guide" open={expanded}>
    <summary><ChevronRight size={13} /><BookOpen size={14} /> Proof guide</summary>
    <div className="proof-guide-content">
      {text.trim().split(/\n\s*\n/).map((paragraph, index) => <p key={index}>
        {paragraph.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, partIndex) => {
          if (part.startsWith("`") && part.endsWith("`") && part.length > 1) return <code key={partIndex}>{part.slice(1, -1)}</code>
          if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <strong key={partIndex}>{part.slice(2, -2)}</strong>
          return <Fragment key={partIndex}>{part}</Fragment>
        })}
      </p>)}
    </div>
  </details>
}

function App() {
  const [deck, setDeck] = useState(initialDeck)
  const [session, setSession] = useState(() => getSession(deck))
  const { settings, update: updateSettings, error: settingsError } = useDisplaySettings()
  const { theme, themeLayouts: themeOverrides, guideHeight, guideExpanded, wrapTargets, showStepTrace, showInlineGoals } = settings
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState("workspace")
  const [palette, setPalette] = useState<Palette>(null)
  const [openDocs, setOpenDocs] = useState<ReferenceDoc[]>([])
  const [activeTab, setActiveTab] = useState("proof")
  const [navigatorOpen, setNavigatorOpen] = useState(() => window.innerWidth >= 1000)
  const [viewerOpen, setViewerOpen] = useState(() => window.innerWidth >= 1000)
  const [problemsOpen, setProblemsOpen] = useState(true)
  const [notice, setNotice] = useState("")
  const [collapsed, setCollapsed] = useState<string[]>([])
  const [cursor, setCursor] = useState(() => {
    const entry = initialEntry(deck, session)
    return initialCursor(deck, entry, proofSource(entry, session))
  })
  const [inspected, setInspected] = useState(cursor)
  const [inspectorTab, setInspectorTab] = useState("state")
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState<CheckResult | null>(null)
  const [goalTrace, setGoalTrace] = useState<GoalTrace | null>(null)
  const [scopeTrace, setScopeTrace] = useState<GoalTrace | null>(null)
  const [navigatorPreview, setNavigatorPreview] = useState<{ item: Entry; top: number; left: number } | null>(null)
  const editor = useRef<EditorApi | null>(null)
  const navigatorList = useRef<HTMLDivElement>(null)
  const commandLauncher = useRef<HTMLButtonElement>(null)
  const settingsReturn = useRef<HTMLElement | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const saveError = useLocalSave(`prooflab.session.${deck.key}`, session)
  const scheduledCheck = useRef<number | undefined>(undefined)
  const latestJob = useRef(0)
  const inFlight = useRef<Promise<void> | null>(null)
  const inspectorCache = useRef(new Map<string, InspectorSnapshot>())
  const inspectorPane = useRef<HTMLElement>(null)
  const inspectorScroll = useRef(new Map<string, number>())

  const entry = initialEntry(deck, session)
  const source = proofSource(entry, session)
  const cacheKey = inspectorKey(deck, entry)
  const inspectorTabKey = `${cacheKey}:${inspectorTab}`
  const position = deck.entries.indexOf(entry)
  const next = deck.entries.slice(position + 1).find((item) => item.kind !== "definition")
  const previous = position > 0 ? deck.entries[position - 1] : undefined
  const diagnostics = result?.diagnostics ?? noDiagnostics
  const notation = useMemo(() => deckNotation(deck), [deck])
  const inlineGoals = useMemo(() => showInlineGoals ? beforeStepGoals(source, goalTrace, scopeTrace) : undefined,
    [source, goalTrace, scopeTrace, showInlineGoals])
  const subgoals = useMemo(() => checkedSubgoals(source, goalTrace, scopeTrace), [source, goalTrace, scopeTrace])
  const inspectedLine = inspected.line
  const activeSubgoals = subgoalPath(source, subgoals, inspectedLine)
  const finished = finishedLine(source, inspectedLine, inspected.column)
  const boundary = inspectedLine + (finished ? 1 : 0)
  const prefix = proofBeforeLine(source, boundary)
  const checkedPrefix = goalTrace !== null && proofBeforeLine(goalTrace.source, boundary) === prefix
  const inspection = (!checkedPrefix ? goalTrace?.previous : undefined)
    ?? inspectProof(entry, source, subgoals, goalTrace?.result ?? result, inspectedLine, checkedPrefix && finished === "step")
  const isDefinition = entry.kind === "definition"
  const complete = result?.status === "verified"
  const exercises = deck.entries.filter((item) => item.kind !== "definition" && !item.worked)
  const propositionCount = exercises.length
  const completedExercises = exercises.filter((item) => session.verified.includes(item.id)).length
  const themeLayout = useMemo(() => resolvedLayout(theme, themeOverrides[theme]), [theme, themeOverrides])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme.toLowerCase()
    for (const field of layoutFields) root.style.setProperty(field.css, `${themeLayout[field.id]}px`)
    root.style.setProperty("--guide-height", `${guideHeight}px`)
    editor.current?.measure()
  }, [theme, themeLayout, guideHeight])

  useEffect(() => {
    const cached = inspectorCache.current.get(cacheKey)
    if (cached?.source === source && cached.result) return
    latestJob.current++
    setResult(null)
    setChecking(true)
    scheduledCheck.current = window.setTimeout(() => executeCheck(false), 320)
    return () => {
      window.clearTimeout(scheduledCheck.current)
      latestJob.current++
    }
  }, [deck, entry, source])

  useEffect(() => {
    if (activeTab === "proof") editor.current?.measure()
  }, [activeTab])

  useEffect(() => {
    if (navigatorOpen) {
      navigatorList.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" })
    }
  }, [deck, entry, navigatorOpen])

  useEffect(() => {
    const compact = window.matchMedia("(max-width: 999px)")
    const update = (event: MediaQueryListEvent) => {
      if (event.matches) setNavigatorOpen(false)
    }
    compact.addEventListener("change", update)
    return () => compact.removeEventListener("change", update)
  }, [])

  useEffect(() => {
    if ((!viewerOpen && !showInlineGoals) || isDefinition || checkedPrefix || !prefix.trim()) return
    let canceled = false
    // Include the active step only when the cursor has passed its terminator.
    const timer = window.setTimeout(() => {
      void checkProof(deck, entry, prefix, session.proofs, false).then((checked) => {
        if (!canceled && checked.states.length) {
          const snapshot = { source: prefix, result: checked }
          setGoalTrace((trace) => trace && proofBeforeLine(trace.source, boundary) === prefix
            ? trace : snapshot)
          setScopeTrace((trace) => trace?.source.startsWith(prefix + "\n") ? trace : snapshot)
        }
      }).catch(() => { /* The full check reports errors and availability. */ })
    }, 60)
    return () => {
      canceled = true
      window.clearTimeout(timer)
    }
  }, [deck, entry, viewerOpen, showInlineGoals, isDefinition, prefix, boundary, checkedPrefix])

  function openDoc(doc: ReferenceDoc) {
    setOpenDocs((current) => current.some((item) => item.id === doc.id)
      ? current.map((item) => item.id === doc.id ? doc : item)
      : [...current, doc])
    setActiveTab(doc.id)
    setPalette(null)
  }

  function closeDoc(id: string) {
    if (activeTab === id) {
      const prior = openDocs[openDocs.findIndex((doc) => doc.id === id) - 1]
      setActiveTab(prior?.id ?? "proof")
    }
    setOpenDocs((current) => current.filter((doc) => doc.id !== id))
  }

  function resolveReference(token: string, line: number) {
    const bracketed = token.startsWith("[") && token.endsWith("]")
    const name = bracketed ? token.slice(1, -1) : token
    const snapshot = inspectProof(entry, source, subgoals, result, line)
    const context = snapshot.goals[0]?.context ?? snapshot.declared
    const binding = context.find((binder) => binder.id === name)
    if (binding) return bindingReference(deck.key, entry, binding, subgoals)
    const subgoal = subgoals.findLast((goal) => !goal.case && goal.label === name && goal.line <= line)
    if (subgoal) return bindingReference(deck.key, entry, { id: name, type: subgoal.target }, subgoals)
    const declaration = deck.entries.find((item) => item.id === name || "prooflab_" + item.id === name)
    if (declaration) return entryReference(deck, declaration, entry, session.verified)
    return bracketed ? unknownReference(name) : undefined
  }

  function completeTerm(before: string, line: number) {
    const prior = proofBeforeLine(source, line)
    const checked = [goalTrace, scopeTrace].find((trace) => trace && proofBeforeLine(trace.source, line) === prior)
    const snapshot = inspectProof(entry, source, subgoals, checked?.result ?? result, line)
    return completeArguments(deck, entry, before, snapshot.goals[0]?.context,
      snapshot.goals.length ? snapshot.goals.map((goal) => goal.target) : [snapshot.selected?.target || entry.goal || ""])
  }

  function executeCheck(useModel: boolean) {
    window.clearTimeout(scheduledCheck.current)
    const job = ++latestJob.current
    setChecking(true)
    const pending = inFlight.current
    const request = (async () => {
      await pending
      if (job !== latestJob.current) return
      try {
        const checked = await checkProof(deck, entry, source, session.proofs, useModel)
        if (job !== latestJob.current) return
        setResult(checked)
        if (checked.states.length) {
          setGoalTrace({ source, result: checked })
          setScopeTrace({ source, result: checked })
        }
        if (checked.status === "verified") {
          setSession((current) => current.verified.includes(entry.id) ? current : { ...current, verified: [...current.verified, entry.id] })
        } else if (checked.status === "error" || checked.status === "open") {
          setSession((current) => !current.verified.includes(entry.id) ? current : {
            ...current, verified: current.verified.filter((id) => id !== entry.id),
          })
        }
      } catch (problem) {
        if (job !== latestJob.current) return
        setResult({
          status: "unavailable", states: [], steps: [], subgoals: [], translated: 0, lean: "",
          diagnostics: [{ line: 1, severity: "error", source: "ProofLab", message: String(problem instanceof Error ? problem.message : problem) }],
        })
      } finally {
        if (job === latestJob.current) setChecking(false)
      }
    })()
    inFlight.current = request
  }

  function rememberInspectorScroll() {
    const container = inspectorScrollContainer(inspectorPane.current)
    if (container) inspectorScroll.current.set(inspectorTabKey, container.scrollTop)
  }

  function rememberInspector() {
    rememberInspectorScroll()
    inspectorCache.current.set(cacheKey, {
      source, result: result?.status === "unavailable" ? null : result, goalTrace, cursor,
      inspected, scopeTrace, tab: inspectorTab,
    })
  }

  function restoreInspector(nextDeck: Deck, nextEntry: Entry, nextSession: Session) {
    const nextSource = proofSource(nextEntry, nextSession)
    const cached = inspectorCache.current.get(inspectorKey(nextDeck, nextEntry))
    const saved = cached?.source === nextSource ? cached : undefined
    const position = saved?.cursor ?? initialCursor(nextDeck, nextEntry, nextSource)
    setResult(saved?.result ?? null)
    setGoalTrace(saved?.goalTrace ?? null)
    setScopeTrace(saved?.scopeTrace ?? null)
    setChecking(!saved?.result)
    setCursor(position)
    setInspected(saved?.inspected ?? position)
    setInspectorTab(saved?.tab ?? "state")
  }

  function select(item: Entry) {
    setNavigatorPreview(null)
    setActiveTab("proof")
    setPalette(null)
    if (item.id === entry.id) return
    latestJob.current++
    rememberInspector()
    restoreInspector(deck, item, session)
    setNotice("")
    setSession((current) => ({ ...current, active: item.id }))
    if (window.innerWidth < 1000) setNavigatorOpen(false)
  }

  function edit(text: string) {
    if (text === source) return
    latestJob.current++
    setChecking(true)
    setResult(null)
    inspectorCache.current.delete(cacheKey)
    // Later propositions can depend on this draft. Preserve their cursor and tab while dropping checks.
    for (const later of deck.entries.slice(position + 1)) {
      const key = inspectorKey(deck, later)
      const cached = inspectorCache.current.get(key)
      if (cached) inspectorCache.current.set(key, { ...cached, result: null, goalTrace: null, scopeTrace: null })
    }
    // Keep the displayed goal while Lean checks the newly edited prefix.
    setGoalTrace((trace) => trace && checkedPrefix ? { ...trace, previous: inspection } : trace)
    setSession((current) => ({
      ...current,
      proofs: { ...current.proofs, [entry.id]: text },
      verified: current.verified.filter((id) => deck.entries.findIndex((item) => item.id === id) < position),
    }))
  }

  function previewSymbol(item: Entry, element: HTMLElement) {
    const bounds = element.getBoundingClientRect()
    if (bounds.right + 200 > window.innerWidth) return
    setNavigatorPreview({ item, top: Math.min(bounds.top, window.innerHeight - 145), left: bounds.right + 8 })
  }

  function importDeck(text: string, filename: string) {
    try {
      const opened = openDeckSource(text, filename)
      const saved = getSession(opened)
      const selected = opened.entries.find((item) => item.id === saved.active) ?? opened.entries[0]
      latestJob.current++
      rememberInspector()
      restoreInspector(opened, selected, saved)
      setDeck(opened)
      setActiveTab("proof")
      setSession({ ...saved, active: selected.id })
      setCollapsed([])
      setNotice("")
      try {
        localStorage.setItem("prooflab.deck", JSON.stringify({
          source: opened.source, filename: opened.filename,
          bundled: opened.key === naturalNumbersDeck.key ? opened.key : undefined,
        }))
      }
      catch { setNotice("The deck is open for this session. Local storage is full or unavailable.") }
    } catch (problem) {
      setNotice(problem instanceof Error ? problem.message : String(problem))
    }
  }

  async function openDeck() {
    setPalette(null)
    if (!native) {
      fileInput.current?.click()
      return
    }
    try {
      const path = await open({ title: "Open an exercise deck", filters: [{ name: "ProofLab deck", extensions: ["toml"] }] })
      if (path) importDeck(await invoke<string>("read_deck", { path }), path.split(/[/\\]/).at(-1) ?? "deck.toml")
    } catch (problem) {
      setNotice(String(problem))
    }
  }

  async function browserFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    try {
      if (!file.name.endsWith(".toml")) throw new Error("Choose a .toml exercise deck.")
      if (file.size > 1_048_576) throw new Error("Exercise decks must be 1 MB or smaller.")
      importDeck(await file.text(), file.name)
    } catch (problem) {
      setNotice(problem instanceof Error ? problem.message : String(problem))
    }
  }

  function loadBundledDeck(bundledDeck: Deck) {
    setPalette(null)
    if (deck.key !== bundledDeck.key) importDeck(bundledDeck.source, bundledDeck.filename)
    else setNotice("")
  }

  function reveal(line: number) {
    if (activeTab === "proof") editor.current?.jump(line)
    else {
      setActiveTab("proof")
      window.requestAnimationFrame(() => editor.current?.jump(line))
    }
  }

  function openSettings(trigger: HTMLElement | null, section = "workspace") {
    settingsReturn.current = trigger
    setSettingsSection(section)
    setPalette(null)
    setSettingsOpen(true)
  }

  function showProofViewer() {
    if (window.innerWidth < 1000) setNavigatorOpen(false)
    setViewerOpen(true)
  }

  function toggleNavigator() {
    if (!navigatorOpen && window.innerWidth < 1000) {
      rememberInspectorScroll()
      setViewerOpen(false)
    }
    setNavigatorOpen(!navigatorOpen)
  }

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (settingsOpen) return
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === "k" || key === "p" || key === "o" || key === "enter") {
        event.preventDefault()
        if (key === "k") setPalette((current) => current === "commands" ? null : "commands")
        if (key === "p") setPalette((current) => current === "symbols" ? null : "symbols")
        if (key === "o") void openDeck()
        if (key === "enter" && !palette) executeCheck(true)
      }
    }
    window.addEventListener("keydown", handle, true)
    return () => window.removeEventListener("keydown", handle, true)
  })

  const groups: { name: string; entries: Entry[] }[] = []
  for (const item of deck.entries) {
    if (groups.at(-1)?.name === item.section) groups.at(-1)?.entries.push(item)
    else groups.push({ name: item.section, entries: [item] })
  }

  const references = [...entry.variables ?? [], ...entry.hypotheses ?? []].map((binder) => binder.id)
    .concat(deck.entries.slice(0, position).map((item) => item.id))

  return <div className={`app-shell ${native && mac ? "native-mac" : ""}`}>
    <input type="file" className="sr-only" tabIndex={-1} ref={fileInput} accept=".toml" onChange={(event) => void browserFile(event)} />
    <header className="titlebar" data-tauri-drag-region>
      <Button ref={commandLauncher} className="command-launch" aria-label="Search commands…" variant="outline" onClick={() => setPalette("commands")}><Search size={15} /><span>Search commands…</span><kbd>{mod} K</kbd></Button>
      <div className="title-actions">
        <Button className="top-open" aria-label="Open deck" onClick={() => void openDeck()} title={`Open deck (${mod} O)`}><FolderOpen size={16} /><span>Open deck</span></Button>
        <Button variant="default" className="check-button" title={`Check with Lean (${mod} Enter)`} onClick={() => executeCheck(true)}>
          {checking ? <span className="check-spinner" /> : <Play size={14} fill="currentColor" />} <span>{isDefinition ? "Check definition" : "Check proof"}</span>
        </Button>
      </div>
    </header>

    <div className={`workspace ${navigatorOpen ? "with-navigator" : ""} ${viewerOpen ? "with-viewer" : ""}`}>
      <nav className="activity" aria-label="Workspace tools">
        <Button aria-label="Toggle symbol navigator" title="Symbol navigator" aria-pressed={navigatorOpen} className={navigatorOpen ? "active" : ""} onClick={toggleNavigator}><ListTree size={21} /></Button>
        <Button aria-label="Find a symbol" title="Find a symbol" onClick={() => setPalette("symbols")}><Search size={20} /></Button>
        <Button aria-label="Toggle proof viewer" title="Proof inspector" aria-pressed={viewerOpen} onClick={() => {
          if (viewerOpen) { rememberInspectorScroll(); setViewerOpen(false) }
          else showProofViewer()
        }}><Layers3 size={20} /></Button>
        <div className="activity-spacer" />
        <Button aria-label="ProofScript reference" title="ProofScript reference" onClick={() => setPalette("docs")}><CircleHelp size={20} /></Button>
        <Button aria-label="Settings" title="Settings" onClick={(event) => openSettings(event.currentTarget)}><Settings2 size={20} /></Button>
      </nav>

      {navigatorOpen && <aside className="navigator" aria-label="Symbol navigator">
        <div className="panel-heading"><span>Navigator</span><Button className="icon-button" title="Find a symbol" aria-label="Search symbols" onClick={() => setPalette("symbols")}><Search size={15} /></Button></div>
        <div className="deck-heading"><div className="deck-icon"><BookOpen size={17} /></div><div><strong>{deck.title}</strong><code>{deck.filename}</code></div></div>
        <div className="symbol-list" ref={navigatorList} onScroll={() => setNavigatorPreview(null)}>
          {groups.map((group, index) => {
            const groupKey = `${index}:${group.name}`
            const expanded = !collapsed.includes(groupKey)
            return <div className="symbol-group" key={groupKey}>
              <button className="group-toggle" onClick={() => setCollapsed((current) => expanded ? [...current, groupKey] : current.filter((key) => key !== groupKey))} aria-expanded={expanded}>
                <ChevronRight size={13} className={expanded ? "group-expanded" : ""} /><span>{group.name}</span><small>{group.entries.length}</small>
              </button>
              {expanded && group.entries.map((item) => {
                const definition = item.kind === "definition"
                const active = item.id === entry.id
                const Icon = definition ? Braces : item.worked ? BookOpen : Target
                return <button className={`symbol-row ${active ? "selected" : ""}`} key={item.id} aria-current={active ? "page" : undefined}
                  aria-describedby={navigatorPreview?.item.id === item.id ? "navigator-preview" : undefined}
                  onPointerEnter={(event) => { if (event.pointerType !== "touch") previewSymbol(item, event.currentTarget) }}
                  onPointerLeave={() => setNavigatorPreview(null)}
                  onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) previewSymbol(item, event.currentTarget) }}
                  onBlur={() => setNavigatorPreview(null)} onClick={() => select(item)}>
                  <Icon size={14} className={definition ? "definition-icon" : "theorem-icon"} />
                  <span className="symbol-label"><span>{item.title}</span><code>[{item.id}]</code></span>
                  {session.verified.includes(item.id) && <Check size={13} className="done-text symbol-state" />}
                  {active && !session.verified.includes(item.id) && <span className="symbol-active-dot" />}
                </button>
              })}
            </div>
          })}
        </div>
        <div className="deck-progress">
          <div><span>Deck progress</span><code>{completedExercises} / {propositionCount}</code></div>
          <progress max={Math.max(propositionCount, 1)} value={completedExercises} aria-label="Verified propositions" />
        </div>
      </aside>}
      {navigatorOpen && !palette && !settingsOpen && navigatorPreview && <div id="navigator-preview" role="tooltip" className="navigator-tooltip"
        style={{ top: navigatorPreview.top, left: navigatorPreview.left, maxWidth: window.innerWidth - navigatorPreview.left - 10 }}>
        <code>[{navigatorPreview.item.id}]</code>
        <MathFormula text={navigatorPreview.item.statement} latex={navigatorPreview.item.latex} notation={notation}
          leanSource={navigatorPreview.item.goal ?? navigatorPreview.item.value} wrap />
      </div>}

      <main className="main-pane">
        <Tabs value={activeTab} onValueChange={setActiveTab} className="workbench-tabs" activationMode="manual">
          <WorkbenchTabs {...{ entry, complete, previous, next, viewerOpen, select, activeTab, closeDoc }}
            tabs={openDocs} showViewer={showProofViewer} />
          {!!notice && <div className="notice" role="alert"><CircleAlert size={16} /><span>{notice}</span><Button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={14} /></Button></div>}
          <DocumentationPages tabs={openDocs} activeTab={activeTab} select={select}
            resolveEntry={(doc) => doc.deckKey === deck.key ? deck.entries.find((item) => item.id === doc.entryId) : undefined}>
            <section className="goal-stack" aria-label="Proposition and active subgoals">
              <div className="proposition">
                <div className="breadcrumb"><span>{deck.title}</span>{entry.section !== deck.title && <><ChevronRight size={13} /><span>{entry.section}</span></>}<ChevronRight size={13} /><span>{isDefinition ? "Definition" : entry.kind === "proposition" ? "Proposition" : "Theorem"}</span></div>
                <div className="proposition-heading">
                  <h1>{entry.title}</h1>
                  <div className="proposition-status">
                    {entry.worked && <span className="worked-example"><BookOpen size={13} /> Worked example</span>}
                    <span className={complete ? "proof-complete" : "sr-only"} role="status">
                      {complete && <><CircleCheck size={15} /> Proof complete</>}
                    </span>
                  </div>
                </div>
                <code className="proposition-reference">[{entry.id}]</code>
                <div className="formal-statement"><MathFormula text={entry.statement} latex={entry.latex} notation={notation}
                  leanSource={entry.goal ?? entry.value} display wrap={wrapTargets} /></div>
                {entry.description && <p>{entry.description}</p>}
              </div>
              {!!activeSubgoals.length && <div className="subgoal-stack">
                {activeSubgoals.map((goal) => <button className={`subgoal-row${goal.closed ? " solved" : ""}`} style={{ paddingLeft: 20 + (goal.depth - 1) * 16 }} key={goal.line} onClick={() => reveal(goal.line)}>
                  <span className="subgoal-arrow">↳</span><span className="subgoal-name">{goal.case ? "Case" : "Subgoal"}</span><code>{goal.label}</code>
                  {goal.target && <strong><MathFormula text={goal.target} notation={notation} wrap={wrapTargets} /></strong>}
                  {goal.closed != null && <span className="scope-state">{goal.closed ? <><Check size={13} /> Solved</> : "Open"}</span>}
                  <ChevronDown size={13} className="subgoal-chevron" />
                </button>)}
              </div>}
            </section>
            {isDefinition ? <section className="definition-body"><div className="editor-heading"><Braces size={14} /> Definition</div>
              {entry.guidance?.trim() && <ProofGuide key={`guide:${deck.key}:${entry.id}`} text={entry.guidance} expanded={guideExpanded} />}
              <pre>{result?.lean?.split("\n").find((line) => line.startsWith(`def prooflab_${entry.id} `)) ?? `def prooflab_${entry.id} ${entry.signature} := ${entry.value}`}</pre>
            </section>
              : <section className="editor-pane">
                <div className="editor-heading"><span><Braces size={14} /> ProofScript</span><Button onClick={() => setPalette("docs")} title="ProofScript documentation" className="reference-launch"><CircleHelp size={13} /><span>Reference</span></Button></div>
                {entry.guidance?.trim() && <ProofGuide key={`guide:${deck.key}:${entry.id}`} text={entry.guidance} expanded={guideExpanded} />}
                <ProofEditor key={`${deck.key}:${entry.id}`} text={source} references={references} diagnostics={diagnostics}
                  inlineGoals={inlineGoals} notation={notation}
                  completeTerm={completeTerm}
                  initialCursor={cursor}
                  onEdit={edit} onCursor={(line, column) => setCursor({ line, column })} onInspect={(line, column) => setInspected({ line, column })}
                  resolveReference={resolveReference} openDoc={openDoc} onReady={(api) => { editor.current = api }} />
                {complete && next && <Button className="next-button" variant="outline" onClick={() => select(next)}><Check size={14} /> Next proposition <ArrowRight size={15} /></Button>}
              </section>}
            <Problems diagnostics={diagnostics} checking={checking} open={problemsOpen} onToggle={() => setProblemsOpen(!problemsOpen)} reveal={reveal} />
          </DocumentationPages>
        </Tabs>
      </main>

      {viewerOpen && <ProofView deck={deck} verified={session.verified} openDoc={openDoc} entry={entry}
        inspection={inspection} result={result} lean={result?.lean || goalTrace?.result.lean || ""}
        wrapTargets={wrapTargets} notation={notation}
        step={showStepTrace ? goalTrace?.result.steps?.findLast((step) => step.line <= inspectedLine) : undefined}
        tab={inspectorTab} pane={inspectorPane} scrollTop={inspectorScroll.current.get(inspectorTabKey) ?? 0}
        onTabChange={(tab) => { rememberInspectorScroll(); setInspectorTab(tab) }}
        subgoals={subgoals} checking={checking} reveal={reveal}
        close={() => { rememberInspectorScroll(); setViewerOpen(false) }} />}
    </div>

    <footer className="statusbar">
      <div><Button className="icon-button" title="Toggle navigator" aria-label="Toggle navigator" onClick={toggleNavigator}><PanelLeft size={13} /></Button>
        <span className="footer-project"><BookOpen size={12} /> {deck.filename}</span>
        <button className="footer-problems" aria-label="Toggle problems" onClick={() => setProblemsOpen(!problemsOpen)}><CircleAlert size={13} /> {diagnostics.length}</button>
      </div>
      <div>{saveError && <span role="status">Draft could not be saved locally</span>}
        {!isDefinition && <code>Ln {cursor.line}, Col {cursor.column}</code>}<span className="footer-language">{isDefinition ? "Lean 4" : "ProofScript"}</span>
        <span className="lean-status"><span className={`status-dot ${result?.status === "unavailable" ? "error" : checking ? "busy" : "done"}`} /> Lean 4</span>
        <Button className="icon-button" title="Change theme" aria-label="Change theme" onClick={() => setPalette("themes")}>{theme === "Paper" ? <Sun size={13} /> : <Moon size={13} />}</Button>
      </div>
    </footer>

    <SettingsPanel open={settingsOpen} section={settingsSection} settings={settings} layout={themeLayout} error={settingsError}
      onSectionChange={setSettingsSection} onOpenChange={setSettingsOpen} onThemeChange={(name) => updateSettings({ theme: name })}
      onDisplayChange={updateSettings} restoreFocus={() => settingsReturn.current?.focus()}
      onLayoutChange={(key, value) => updateSettings((current) => ({
        themeLayouts: { ...current.themeLayouts, [theme]: { ...resolvedLayout(theme, current.themeLayouts[theme]), [key]: value } },
      }))}
      onReset={() => updateSettings((current) => ({
        themeLayouts: { ...current.themeLayouts, [theme]: themeLayouts[theme] },
      }))} />

    <CommandDialog open={palette !== null} onOpenChange={(open) => { if (!open) setPalette(null) }}
      title={palette === "symbols" ? "Go to symbol" : palette === "themes" ? "Color theme" : palette === "language" ? "Insert proof step" : palette === "docs" ? "ProofScript documentation" : "Command palette"}
      placeholder={palette === "symbols" ? "Find a definition or proposition…" : palette === "themes" ? "Choose a theme…" : palette === "language" ? "Find a proof step…" : palette === "docs" ? "Find a keyword or symbol…" : undefined}
      preview={palette === "docs" ? (id) => {
        const doc = referenceTopics.find((item) => item.id === id)
        return doc ? <div className="command-doc-preview" key={doc.id}>
          <div className="command-preview-body"><ReferenceArticle doc={doc} preview /></div>
          <div className="command-preview-footer"><Button variant="outline" onClick={() => openDoc(doc)}>Open in tab <ArrowRight size={14} /></Button></div>
        </div> : <p className="inspector-empty">Choose a topic to preview it.</p>
      } : undefined}>
      {palette === "commands" && <CommandGroup heading="Workspace">
        <CommandItem onSelect={() => void openDeck()}><FolderOpen size={16} /> Open a TOML deck <kbd>{mod} O</kbd></CommandItem>
        <CommandItem onSelect={() => { setPalette(null); executeCheck(true) }}><Play size={16} /> Check proof <kbd>{mod} ↵</kbd></CommandItem>
        <CommandItem onSelect={() => setPalette("symbols")}><Search size={16} /> Go to symbol <kbd>{mod} P</kbd></CommandItem>
        <CommandItem onSelect={() => setPalette("themes")}><Moon size={16} /> Change color theme</CommandItem>
        <CommandItem keywords={["preferences", "proof guide", "wrap", "inspector"]} onSelect={() => openSettings(commandLauncher.current)}><Settings2 size={16} /> Open settings</CommandItem>
        <CommandItem keywords={["spacing", "density", "padding", "corners"]} onSelect={() => openSettings(commandLauncher.current, "appearance")}><Settings2 size={16} /> Customize appearance</CommandItem>
        <CommandItem keywords={["docs", "help", "reference", "keywords"]} onSelect={() => setPalette("docs")}><BookOpen size={16} /> ProofScript documentation</CommandItem>
        <CommandItem disabled={isDefinition || activeTab !== "proof"} onSelect={() => setPalette("language")}><Braces size={16} /> Insert proof step</CommandItem>
        <CommandItem keywords={["learn", "tutorial", "academy"]} onSelect={() => loadBundledDeck(naturalNumbersDeck)}><BookOpen size={16} /> Open Natural Numbers deck</CommandItem>
        <CommandItem onSelect={() => loadBundledDeck(starterDeck)}><BookOpen size={16} /> Open Foundations sample deck</CommandItem>
        {next && <CommandItem onSelect={() => select(next)}><ArrowDown size={16} /> Go to next proposition</CommandItem>}
      </CommandGroup>}
      {palette === "symbols" && <CommandGroup heading={deck.title}>{deck.entries.map((item) => <CommandItem key={item.id} value={`${item.title} ${item.id}`} onSelect={() => select(item)}>
        {item.kind === "definition" ? <Braces size={16} /> : <Target size={16} />} {item.title} <small>{item.section}</small>
      </CommandItem>)}</CommandGroup>}
      {palette === "themes" && <CommandGroup heading="Color theme">{themeNames.map((color) => <CommandItem key={color} onSelect={() => { updateSettings({theme: color}); setPalette(null) }}>
        {color === "Paper" ? <Sun size={16} /> : <Moon size={16} />} {color} {theme === color && <Check size={14} className="command-trailing" />}
      </CommandItem>)}</CommandGroup>}
      {palette === "docs" && referenceGroups.map((group) => <CommandGroup key={group} heading={group}>
        {referenceTopics.filter((doc) => doc.group === group).map((doc) => <CommandItem key={doc.id} value={doc.id}
          keywords={[doc.title, ...doc.tokens]} onSelect={() => openDoc(doc)}>
          <BookOpen size={15} /> {doc.title}
        </CommandItem>)}
      </CommandGroup>)}
      {palette === "language" && <CommandGroup heading={isDefinition ? "ProofScript" : "Insert proof step"}>
        {[
          ["From a hypothesis", "From [H1], we have "],
          ["Open a subgoal", "To show [S1]: "],
          ["Induct on a natural number", "Induct on "],
          ["Open the zero case", "Case zero:"],
          ["Open the successor case", "Case successor as k, [IH]:"],
          ["Conclude algebraically", "Therefore, algebraically, "],
          ["Use a reference", "Use [H1]."],
          ["Introduce a hypothesis", "Introduce h."],
          ["Split a goal", "Split."],
          ["Take a hypothesis apart", "Take [H1] apart as hLeft, hRight."],
          ["Prove the left disjunct", "Left."],
          ["Prove the right disjunct", "Right."],
          ["Use your own justification", "By "],
        ].map(([label, example]) => <CommandItem key={label} disabled={isDefinition} value={`${label} ${example}`} onSelect={() => {
          setPalette(null)
          window.setTimeout(() => editor.current?.insert(example), 50)
        }}>{label.startsWith("Use your") ? <Sparkles size={16} /> : <Braces size={16} />} {label} <small>{example}</small></CommandItem>)}
      </CommandGroup>}
    </CommandDialog>
  </div>
}

export default App
