import { Fragment, Suspense, lazy, useEffect, useMemo, useRef, useState, type ChangeEvent } from "react"
import { isTauri, invoke } from "@tauri-apps/api/core"
import { open } from "@tauri-apps/plugin-dialog"
import {
  ArrowDown, ArrowRight, BookOpen, BookText, Braces, Check, CircleCheck, ChevronDown, ChevronRight, CircleAlert, CircleHelp,
  FolderOpen, Layers3, ListTree, Moon, PanelLeft, Play, Search, Settings2, Sparkles, Store, Sun, Target, X,
} from "lucide-react"
import { bundledDecks, checkProof, completeArguments, naturalNumbersDeck, openDeckSource, previousFoundationsKey, starterDeck, stored, topologyDeck, type CheckResult, type Deck, type Entry, type Proofs } from "./deck"
import { MathFormula } from "./components/MathFormula"
import ProofEditor, { type EditorApi } from "./components/ProofEditor"
import { inspectorScrollContainer, Problems, ProofView } from "./components/ProofPanels"
import { beforeStepGoals, checkedSubgoals, finishedLine, inspectProof, openCases, proofBeforeLine, subgoalPath } from "./proofState"
import { deckNotation } from "./leanNotation"
import { bindingReference, entryReference, unknownReference } from "./proofSymbols"
import { leanReference, referenceGroups, referenceTopics, type ReferenceDoc } from "./proofReference"
import { DocumentationPages, Workbench, WorkbenchTabs } from "./components/DocumentationTabs"
import { DocsOutline } from "./components/DocsOutline"
import type { DocHeading } from "./components/DocsWorkspace"
import { ReferenceArticle } from "./components/ReferenceDoc"
import { SettingsPanel } from "./components/SettingsPanel"
import { useDisplaySettings } from "./settings"
import { layoutFields, resolvedLayout, themeNames, themeLayouts } from "./themes"
import { Button, CommandDialog, CommandGroup, CommandItem, TabsContent } from "./components/ui/workspace"
import { BookMarketplace, BookSwitcher } from "./components/BookMarketplace"
import { composeBook, errorMessage, isExercise, loadBookLibrary, readBookSession, saveBookSession, type ReadingDeck } from "./books"
import { InspectorCache, type GoalTrace } from "./inspectorCache"

const DocsWorkspace = lazy(() => import("./components/DocsWorkspace"))

type Palette = "commands" | "symbols" | "themes" | "language" | "docs" | null
type Session = { proofs: Proofs; verified: string[]; active?: string }
const blankSession: Session = { proofs: {}, verified: [] }
const noDiagnostics: CheckResult["diagnostics"] = []
const native = isTauri()
const mac = /Mac/.test(navigator.platform)
const mod = mac ? "⌘" : "Ctrl"
const sampleId = "linear_equation"

type CheckQueue = { running: boolean; next?: () => Promise<void> }

function queueCheck(queue: CheckQueue, check: () => Promise<void>) {
  // A request that hasn't started only needs to check the latest draft.
  queue.next = check
  if (queue.running) return
  queue.running = true
  void (async () => {
    try {
      while (queue.next) {
        const next = queue.next
        queue.next = undefined
        await next()
      }
    } finally {
      queue.running = false
    }
  })()
}

type SavedDeck = { source: string; filename: string; bundled?: string; bookId?: string }

function initialDeck(): ReadingDeck {
  const saved = stored<SavedDeck | null>("prooflab.deck", null)
  const bundled = bundledDecks.find((deck) => deck.key === saved?.bundled)
  if (bundled) return bundled
  try {
    if (saved?.bookId) return composeBook(loadBookLibrary(), saved.bookId)
    return saved ? openDeckSource(saved.source, saved.filename) : starterDeck
  } catch {
    return starterDeck
  }
}

function getSession(deck: ReadingDeck) {
  if (deck.book) return readBookSession(deck)
  const current = stored<Session | null>(`prooflab.session.${deck.key}`, null)
  if (current) return current
  return deck.key === starterDeck.key ? stored(`prooflab.session.${previousFoundationsKey}`, blankSession) : blankSession
}

function initialEntry(deck: ReadingDeck, session: Session) {
  return deck.entries.find((entry) => entry.id === session.active)
    ?? deck.entries.find((entry) => deck.book && deck.book.owners[entry.id] === deck.book.id)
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

function inspectorKey(deck: ReadingDeck, entry: Entry) {
  return `${deck.key}:${deck.book?.revision ?? ""}:${entry.id}`
}

function useSessionSave(deck: ReadingDeck, session: Session) {
  const [error, setError] = useState(false)
  useEffect(() => {
    try {
      if (deck.book) saveBookSession(deck, session)
      else localStorage.setItem(`prooflab.session.${deck.key}`, JSON.stringify(session))
      setError(false)
    } catch {
      setError(true)
    }
  }, [deck, session])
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
  const [bookLibrary, setBookLibrary] = useState(loadBookLibrary)
  const [recentImport, setRecentImport] = useState<Deck | null>(() => {
    const saved = stored<SavedDeck | null>("prooflab.recent-import", null)
    try {
      if (!deck.book && ![starterDeck.key, naturalNumbersDeck.key].includes(deck.key)) return deck
      return saved ? openDeckSource(saved.source, saved.filename) : null
    } catch { return null }
  })
  const [runtimeStatus, setRuntimeStatus] = useState<"unknown" | "missing" | "installing" | "ready">("unknown")
  const [runtimeError, setRuntimeError] = useState("")
  const { settings, update: updateSettings, error: settingsError } = useDisplaySettings()
  const { theme, themeLayouts: themeOverrides, guideHeight, guideExpanded, wrapTargets, showStepTrace, showInlineGoals } = settings
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsSection, setSettingsSection] = useState("workspace")
  const [palette, setPalette] = useState<Palette>(null)
  const [openDocs, setOpenDocs] = useState<ReferenceDoc[]>([])
  const [activeTab, setActiveTab] = useState("proof")
  const [docsPage, setDocsPage] = useState("walkthrough")
  const [docOutline, setDocOutline] = useState<DocHeading[]>([])
  const [hoverDoc, setHoverDoc] = useState<ReferenceDoc>()
  const [hoverSymbol, setHoverSymbol] = useState<string>()
  const [searchQuery, setSearchQuery] = useState("")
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
  const saveError = useSessionSave(deck, session)
  const scheduledCheck = useRef<number | undefined>(undefined)
  const latestJob = useRef(0)
  const fullQueue = useRef<CheckQueue>({ running: false })
  const goalQueue = useRef<CheckQueue>({ running: false })
  const [inspectorCache] = useState(() => new InspectorCache())
  const inspectorPane = useRef<HTMLElement>(null)
  const inspectorScroll = useRef(new Map<string, number>())

  const entry = initialEntry(deck, session)
  const owner = deck.book?.owners[entry.id]
  const scopedDeck = useMemo(() => owner && owner !== deck.book?.id ? composeBook(bookLibrary, owner) : deck, [bookLibrary, deck, owner])
  const scopedPosition = scopedDeck.entries.findIndex((item) => item.id === entry.id)
  const scopedEntry = scopedDeck.entries[scopedPosition] ?? entry
  const needsRuntime = native && scopedDeck.runtime === "mathlib"
  const canCheck = !needsRuntime || runtimeStatus === "ready"
  const marketplaceOpen = activeTab === "marketplace"
  const documentationOpen = activeTab === "documentation"
  const source = proofSource(entry, session)
  const cacheKey = inspectorKey(deck, entry)
  const inspectorTabKey = `${cacheKey}:${inspectorTab}`
  const position = deck.entries.indexOf(entry)
  const next = deck.entries.slice(position + 1).find((item) => item.kind !== "definition" && !item.library
    && (!deck.book || deck.book.owners[item.id] === owner))
  const previous = position > 0 ? deck.entries[position - 1] : undefined
  const diagnostics = result?.diagnostics ?? noDiagnostics
  const notation = useMemo(() => deckNotation(deck), [deck])
  const headerBindings = useMemo(() => new Set([...entry.variables ?? [], ...entry.hypotheses ?? []]
    .map((binder) => binder.id)), [entry])
  const inlineGoals = useMemo(() => showInlineGoals ? beforeStepGoals(source, goalTrace, scopeTrace) : undefined,
    [source, goalTrace, scopeTrace, showInlineGoals])
  const subgoals = useMemo(() => checkedSubgoals(source, goalTrace, scopeTrace), [source, goalTrace, scopeTrace])
  const inspectedLine = inspected.line
  const activeSubgoals = subgoalPath(source, subgoals, inspectedLine)
  const finished = finishedLine(source, inspectedLine, inspected.column)
  const boundary = inspectedLine + (finished ? 1 : 0)
  const prefix = proofBeforeLine(source, boundary)
  const coversDraft = Boolean(finished) && prefix.trimEnd() === source.trimEnd()
  const checkedPrefix = goalTrace !== null && proofBeforeLine(goalTrace.source, boundary) === prefix
  const inspection = (!checkedPrefix ? goalTrace?.previous : undefined)
    ?? inspectProof(entry, source, subgoals, goalTrace?.result ?? result, inspectedLine, checkedPrefix && finished === "step")
  const availableCases = openCases(source, inspectedLine, inspection.goals)
  const isDefinition = entry.kind === "definition"
  const complete = result?.status === "verified"
  const exercises = deck.entries.filter((item) => isExercise(item) && (!deck.book || deck.book.owners[item.id] === deck.book.id))
  const propositionCount = exercises.length
  const completedExercises = exercises.filter((item) => session.verified.includes(item.id)).length
  const themeLayout = useMemo(() => resolvedLayout(theme, themeOverrides[theme]), [theme, themeOverrides])

  useEffect(() => {
    if (!needsRuntime || runtimeStatus !== "unknown") return
    let active = true
    invoke<boolean>("mathlib_runtime_status").then((ready) => {
      if (active) setRuntimeStatus(ready ? "ready" : "missing")
    }).catch((problem: unknown) => {
      if (active) {
        setRuntimeError(errorMessage(problem))
        setRuntimeStatus("missing")
      }
    })
    return () => { active = false }
  }, [needsRuntime, runtimeStatus])

  const proofInputs = useMemo(() => {
    const own = scopedDeck.book
    if (!own) return session.proofs
    const checked = new Set(session.verified)
    return Object.fromEntries(Object.entries(session.proofs).filter(([id]) =>
      own.owners[id] === own.id || (Object.hasOwn(own.owners, id) && checked.has(id))))
  }, [scopedDeck, session.proofs, session.verified])

  useEffect(() => {
    const root = document.documentElement
    root.dataset.theme = theme.toLowerCase()
    for (const field of layoutFields) root.style.setProperty(field.css, `${themeLayout[field.id]}px`)
    root.style.setProperty("--guide-height", `${guideHeight}px`)
    editor.current?.measure()
  }, [theme, themeLayout, guideHeight])

  useEffect(() => {
    if (!canCheck) {
      setChecking(false)
      return
    }
    const cached = inspectorCache.get(cacheKey)
    if (cached?.source === source && cached.result) return
    latestJob.current++
    setResult(null)
    setChecking(true)
    scheduledCheck.current = window.setTimeout(() => executeCheck(false, !prefix.trim()), 320)
    return () => {
      window.clearTimeout(scheduledCheck.current)
      latestJob.current++
    }
  }, [deck, entry, source, canCheck])

  useEffect(() => {
    if (!deck.book) return
    try {
      const installed = composeBook(bookLibrary, deck.book.id)
      if (installed.book?.revision !== deck.book.revision) switchDeck(installed, activeTab)
    } catch (problem) {
      setNotice(errorMessage(problem))
    }
  }, [bookLibrary])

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
    if (!canCheck || (!viewerOpen && !showInlineGoals) || isDefinition || checkedPrefix || !prefix.trim()) return
    let canceled = false
    const queuedAt = latestJob.current
    // Only the latest waiting prefix needs a check. Independent full checks can
    // continue while the goal lane follows the cursor.
    const queue = goalQueue.current
    const check = async () => {
      if (canceled) return
      if (coversDraft && latestJob.current === queuedAt) {
        await executeCheck(false, true, true)
        return
      }
      try {
        const checked = await checkProof(scopedDeck, entry, prefix, proofInputs, false, true)
        if (!canceled && checked.states.length) {
          const snapshot = { source: prefix, result: checked }
          setGoalTrace((trace) => trace && proofBeforeLine(trace.source, boundary) === prefix
            ? trace : snapshot)
          setScopeTrace((trace) => trace?.source.startsWith(prefix + "\n") ? trace : snapshot)
        }
      } catch { /* The full check reports errors and availability. */ }
    }
    queueCheck(queue, check)
    return () => {
      canceled = true
      if (queue.next === check) queue.next = undefined
    }
  }, [scopedDeck, entry, viewerOpen, showInlineGoals, isDefinition, prefix, boundary, checkedPrefix, canCheck, coversDraft])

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

  async function resolveReference(token: string, line: number) {
    const bracketed = token.startsWith("[") && token.endsWith("]")
    const name = bracketed ? token.slice(1, -1) : token
    const prefix = proofBeforeLine(source, line)
    const latest = [goalTrace, scopeTrace].find((trace) => trace && proofBeforeLine(trace.source, line) === prefix)
    const snapshot = inspectProof(entry, source, subgoals, latest?.result ?? result, line)
    const context = snapshot.goals[0]?.context ?? snapshot.declared
    const binding = context.find((binder) => binder.id === name)
    if (binding) return bindingReference(deck.key, entry, binding, subgoals)
    const subgoal = subgoals.findLast((goal) => !goal.case && goal.label === name && goal.line <= line)
    if (subgoal) return bindingReference(deck.key, entry, { id: name, type: subgoal.target }, subgoals)
    const declaration = scopedDeck.entries.find((item) => item.id === name || "prooflab_" + item.id === name)
    if (declaration) return entryReference(scopedDeck, declaration, scopedEntry, session.verified)
    if (bracketed) return unknownReference(name)
    const leanName = source.split("\n")[line - 1]?.match(/^\s*use lean\s+([A-Za-z_][A-Za-z0-9_.']*)/i)?.[1]?.replace(/\.$/, "")
    if (leanName === name || name.includes(".")) {
      const lookup = await completeArguments(scopedDeck, entry, { before: "Use Lean " + name, lookup: true }).catch(() => null)
      const declaration = lookup?.items[0]?.declaration
      if (declaration) return leanReference(declaration)
    }
    return undefined
  }

  function completeTerm(before: string, line: number) {
    const prior = proofBeforeLine(source, line)
    const checked = [goalTrace, scopeTrace].find((trace) => trace && proofBeforeLine(trace.source, line) === prior)
    const snapshot = inspectProof(entry, source, subgoals, checked?.result ?? null, line)
    const preceding = inspectProof(entry, source, subgoals, checked?.result ?? null, Math.max(1, line - 1), line > 1)
    const target = snapshot.goals[0]?.target
    return completeArguments(scopedDeck, entry, {
      before, proof: prior, proofs: proofInputs,
      context: checked || !prior.trim() ? snapshot.goals[0]?.context ?? snapshot.declared : undefined,
      targets: snapshot.goals.length ? snapshot.goals.map((goal) => goal.target) : [snapshot.selected?.target || entry.goal || ""],
      case_names: checked ? snapshot.goals.flatMap((goal) => goal.name ? [goal.name] : []) : undefined,
      goal_shape: target && target === preceding.goals[0]?.target ? preceding.shape : undefined,
    })
  }

  function executeCheck(useModel: boolean, liveGoals = false, inGoalQueue = false) {
    if (!canCheck) return
    window.clearTimeout(scheduledCheck.current)
    const job = ++latestJob.current
    setChecking(true)
    const request = async () => {
      if (job !== latestJob.current) return
      try {
        const checked = await checkProof(scopedDeck, entry, source, proofInputs, useModel, liveGoals)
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
    }
    if (inGoalQueue) return request()
    queueCheck(liveGoals ? goalQueue.current : fullQueue.current, request)
  }

  function rememberInspectorScroll() {
    const container = inspectorScrollContainer(inspectorPane.current)
    if (!container) return
    const positions = inspectorScroll.current
    positions.delete(inspectorTabKey)
    positions.set(inspectorTabKey, container.scrollTop)
    if (positions.size > 96) {
      const oldest = positions.keys().next().value
      if (oldest !== undefined) positions.delete(oldest)
    }
  }

  function rememberInspector() {
    rememberInspectorScroll()
    inspectorCache.set(cacheKey, {
      source, result: result?.status === "unavailable" ? null : result, goalTrace, cursor,
      inspected, scopeTrace, tab: inspectorTab,
    })
  }

  function restoreInspector(nextDeck: Deck, nextEntry: Entry, nextSession: Session) {
    const nextSource = proofSource(nextEntry, nextSession)
    const cached = inspectorCache.get(inspectorKey(nextDeck, nextEntry))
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
    setChecking(canCheck)
    setResult(null)
    inspectorCache.delete(cacheKey)
    if (deck.book) {
      for (const key of inspectorCache.keys()) {
        if (key.startsWith("book:") && !key.startsWith(`${deck.key}:`)) inspectorCache.delete(key)
      }
    }
    // Later propositions can depend on this draft. Preserve their cursor and tab while dropping checks.
    for (const later of deck.entries.slice(position + 1)) {
      const key = inspectorKey(deck, later)
      const cached = inspectorCache.peek(key)
      if (cached) inspectorCache.set(key, { ...cached, result: null, goalTrace: null, scopeTrace: null })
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

  function switchDeck(opened: ReadingDeck, tab = "proof") {
    const saved = getSession(opened)
    const selected = initialEntry(opened, saved)
    latestJob.current++
    rememberInspector()
    restoreInspector(opened, selected, saved)
    setDeck(opened)
    setActiveTab(tab)
    setSession({ ...saved, active: selected.id })
    setCollapsed([])
    setNavigatorPreview(null)
    setPalette(null)
    setNotice("")
    try {
      const bundled = bundledDecks.some((deck) => deck.key === opened.key)
      localStorage.setItem("prooflab.deck", JSON.stringify({
        source: opened.book || bundled ? "" : opened.source, filename: opened.filename, bookId: opened.book?.id,
        bundled: bundled ? opened.key : undefined,
      }))
    }
    catch { setNotice("The deck is open for this session. Local storage is full or unavailable.") }
  }

  function importDeck(text: string, filename: string) {
    try {
      const opened = openDeckSource(text, filename)
      switchDeck(opened)
      if (!bundledDecks.some((deck) => deck.key === opened.key)) {
        setRecentImport(opened)
        localStorage.setItem("prooflab.recent-import", JSON.stringify({ source: opened.source, filename: opened.filename }))
      }
    } catch (problem) {
      setNotice(errorMessage(problem))
    }
  }

  function openBook(id: string) {
    try { switchDeck(composeBook(bookLibrary, id)) }
    catch (problem) { setNotice(errorMessage(problem)) }
  }

  function openMarketplace() {
    rememberInspectorScroll()
    setPalette(null)
    setNavigatorPreview(null)
    setActiveTab("marketplace")
  }

  function openDocumentation(page?: string) {
    rememberInspectorScroll()
    setNavigatorPreview(null)
    setPalette(null)
    if (page) setDocsPage(page)
    showProofViewer()
    setActiveTab("documentation")
  }

  function openSemanticSearch(query = "goal relates to any") {
    rememberInspectorScroll()
    setPalette(null)
    setSearchQuery(query)
    setInspectorTab("search")
    showProofViewer()
    setActiveTab("proof")
  }

  function switchBook(value: string) {
    const bundled = bundledDecks.find((deck) => deck.key === value)
    if (value.startsWith("book:")) openBook(value.slice(5))
    else if (bundled) loadBundledDeck(bundled)
    else if (recentImport?.key === value) switchDeck(recentImport)
  }

  async function installRuntime() {
    setRuntimeStatus("installing")
    setRuntimeError("")
    try {
      await invoke("install_mathlib_runtime")
      setRuntimeStatus("ready")
    } catch (problem) {
      setRuntimeError(errorMessage(problem))
      setRuntimeStatus("missing")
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
    if (deck.key !== bundledDeck.key) switchDeck(bundledDeck)
    else {
      setActiveTab("proof")
      setNotice("")
    }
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
        if (key === "enter" && !palette && !marketplaceOpen && !documentationOpen) executeCheck(true)
      }
    }
    window.addEventListener("keydown", handle, true)
    return () => window.removeEventListener("keydown", handle, true)
  })

  const groups: { name: string; owner?: string; entries: Entry[] }[] = []
  for (const item of deck.entries) {
    const origin = deck.book?.owners[item.id]
    if (groups.at(-1)?.name === item.section && groups.at(-1)?.owner === origin) groups.at(-1)?.entries.push(item)
    else groups.push({ name: item.section, owner: origin, entries: [item] })
  }

  const references = [...entry.variables ?? [], ...entry.hypotheses ?? []].map((binder) => binder.id)
    .concat(scopedDeck.entries.slice(0, scopedPosition).filter((item) => !scopedDeck.book
      || scopedDeck.book.owners[item.id] === scopedDeck.book.id || item.kind === "definition"
      || item.library || item.worked || session.verified.includes(item.id)).map((item) => item.id))

  return <div className={`app-shell ${native && mac ? "native-mac" : ""}`}>
    <input type="file" className="sr-only" tabIndex={-1} ref={fileInput} accept=".toml" onChange={(event) => void browserFile(event)} />
    <header className="titlebar" data-tauri-drag-region>
      <Button ref={commandLauncher} className="command-launch" aria-label="Search commands…" variant="outline" onClick={() => setPalette("commands")}><Search size={15} /><span>Search commands…</span><kbd>{mod} K</kbd></Button>
      <div className="title-actions">
        <BookSwitcher deck={deck} library={bookLibrary} recentImport={recentImport} onSelect={switchBook}
          onImport={() => void openDeck()} onMarketplace={openMarketplace} />
        <Button className="top-open" aria-label="Open deck" onClick={() => void openDeck()} title={`Open deck (${mod} O)`}><FolderOpen size={16} /><span>Open deck</span></Button>
        <Button variant="default" className="check-button" aria-label={isDefinition ? "Check definition" : "Check proof"}
          disabled={!canCheck || marketplaceOpen || documentationOpen} title={`Check with Lean (${mod} Enter)`} onClick={() => executeCheck(true)}>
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
        <Button aria-label="Open marketplace" title="Marketplace" aria-pressed={marketplaceOpen} className={marketplaceOpen ? "active" : ""}
          onClick={openMarketplace}><Store size={20} /></Button>
        <Button aria-label="Open documentation" title="Documentation" aria-pressed={documentationOpen}
          className={documentationOpen ? "active" : ""} onClick={() => openDocumentation()}><BookText size={20} /></Button>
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
              {group.owner && groups[index - 1]?.owner !== group.owner && <div className="book-origin">
                {group.owner === deck.book?.id ? "Current book" : deck.book?.books[group.owner]?.title}
              </div>}
              <button className="group-toggle" onClick={() => setCollapsed((current) => expanded ? [...current, groupKey] : current.filter((key) => key !== groupKey))} aria-expanded={expanded}>
                <ChevronRight size={13} className={expanded ? "group-expanded" : ""} /><span>{group.name}</span><small>{group.entries.length}</small>
              </button>
              {expanded && group.entries.map((item) => {
                const definition = item.kind === "definition"
                const active = item.id === entry.id
                const Icon = definition ? Braces : item.worked || item.library ? BookOpen : Target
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
          <div><span>{deck.book ? "Book progress" : "Deck progress"}</span><code>{completedExercises} / {propositionCount}</code></div>
          <progress max={Math.max(propositionCount, 1)} value={completedExercises} aria-label="Verified propositions" />
        </div>
      </aside>}
      {navigatorOpen && !palette && !settingsOpen && navigatorPreview && <div id="navigator-preview" role="tooltip" className="navigator-tooltip"
        style={{ top: navigatorPreview.top, left: navigatorPreview.left, maxWidth: window.innerWidth - navigatorPreview.left - 10 }}>
        <code>[{navigatorPreview.item.id}]</code>
        <MathFormula text={navigatorPreview.item.statement} latex={navigatorPreview.item.latex} notation={notation}
          leanSource={navigatorPreview.item.goal ?? navigatorPreview.item.value} wrap />
      </div>}

      <Workbench activeTab={activeTab} onTabChange={(tab) => {
        if (tab === "marketplace") openMarketplace()
        else if (tab === "documentation") openDocumentation()
        else setActiveTab(tab)
      }}>
          <WorkbenchTabs {...{ entry, complete, previous, next, viewerOpen, select, activeTab, closeDoc }}
            tabs={openDocs} showViewer={showProofViewer} />
          {!!notice && <div className="notice" role="alert"><CircleAlert size={16} /><span>{notice}</span><Button className="icon-button" aria-label="Dismiss notification" onClick={() => setNotice("")}><X size={14} /></Button></div>}
          <TabsContent value="marketplace" className="documentation-page">
            <BookMarketplace key={settings.marketplaceRepository} repository={settings.marketplaceRepository}
              library={bookLibrary} onLibraryChange={setBookLibrary} onOpen={openBook} />
          </TabsContent>
          <TabsContent value="documentation" className="docs-tab">
            <Suspense fallback={<p className="inspector-empty" role="status">Loading documentation…</p>}>
              <DocsWorkspace page={docsPage} onPage={setDocsPage} library={bookLibrary} onOutline={setDocOutline} />
            </Suspense>
          </TabsContent>
          <DocumentationPages tabs={openDocs} activeTab={activeTab} select={select}
            resolveEntry={(doc) => doc.deckKey === deck.key || (doc.deckKey?.startsWith("book:") && Object.hasOwn(deck.book?.books ?? {}, doc.deckKey.slice(5)))
              ? deck.entries.find((item) => item.id === doc.entryId) : undefined}>
            {needsRuntime && !canCheck && <section className="book-runtime" aria-label="Mathlib runtime">
              <span role="status">{runtimeError || (runtimeStatus === "installing" ? "Installing the pinned Mathlib runtime. This may take several minutes."
                : runtimeStatus === "unknown" ? "Checking the Mathlib runtime…" : "This book uses Mathlib. Download the compatible runtime to check its proofs.")}</span>
              {runtimeStatus === "missing" && <Button variant="outline" onClick={() => void installRuntime()}>Install Mathlib</Button>}
            </section>}
            <section className="goal-stack" aria-label="Proposition and active subgoals">
              <div className="proposition">
                <div className="breadcrumb"><span>{owner ? deck.book?.books[owner]?.title : deck.title}</span>{entry.section !== deck.title && <><ChevronRight size={13} /><span>{entry.section}</span></>}<ChevronRight size={13} /><span>{isDefinition ? "Definition" : entry.kind === "proposition" ? "Proposition" : "Theorem"}</span></div>
                <div className="proposition-heading">
                  <h1>{entry.title}</h1>
                  <div className="proposition-status">
                    {entry.worked && <span className="worked-example"><BookOpen size={13} /> Worked example</span>}
                    {entry.library && <span className="worked-example"><BookOpen size={13} /> Library rule</span>}
                    <span className={complete ? "proof-complete" : "sr-only"} role="status">
                      {complete && <><CircleCheck size={15} /> Proof complete</>}
                    </span>
                  </div>
                </div>
                <code className="proposition-reference">[{entry.id}]</code>
                <div className="formal-statement"><MathFormula text={entry.statement} latex={entry.latex} notation={notation}
                  leanSource={entry.goal ?? entry.value} display wrap={wrapTargets} bindings={headerBindings} onInspect={setHoverSymbol} /></div>
                {entry.description && <p>{entry.description}</p>}
              </div>
              {!!activeSubgoals.length && <div className="subgoal-stack">
                {activeSubgoals.map((goal) => <button className={`subgoal-row${goal.closed ? " solved" : ""}`} style={{ paddingLeft: 20 + (goal.depth - 1) * 16 }} key={goal.line} onClick={() => reveal(goal.line)}>
                  <span className="subgoal-arrow">↳</span><span className="subgoal-name">{goal.case ? "Case" : "Subgoal"}</span><code>{goal.label}</code>
                  {goal.target && <strong><MathFormula text={goal.target} notation={notation} wrap={wrapTargets} bindings={headerBindings} onInspect={setHoverSymbol} /></strong>}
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
                  resolveReference={resolveReference} openDoc={openDoc} onHoverType={setHoverDoc} onReady={(api) => { editor.current = api }} />
                {complete && next && <Button className="next-button" variant="outline" onClick={() => select(next)}><Check size={14} /> Next proposition <ArrowRight size={15} /></Button>}
              </section>}
            <Problems diagnostics={diagnostics} checking={checking} open={problemsOpen} onToggle={() => setProblemsOpen(!problemsOpen)} reveal={reveal} />
          </DocumentationPages>
      </Workbench>

      {viewerOpen && (documentationOpen ? <DocsOutline headings={docOutline} close={() => setViewerOpen(false)} />
        : <ProofView deck={scopedDeck} verified={session.verified} openDoc={openDoc} entry={scopedEntry}
        inspection={inspection} result={result} lean={result?.lean || goalTrace?.result.lean || ""}
        wrapTargets={wrapTargets} notation={notation}
        step={showStepTrace ? goalTrace?.result.steps?.findLast((step) => step.line <= inspectedLine) : undefined}
        tab={inspectorTab} pane={inspectorPane} scrollTop={inspectorScroll.current.get(inspectorTabKey) ?? 0}
        onTabChange={(tab) => { rememberInspectorScroll(); setInspectorTab(tab) }}
        subgoals={subgoals} availableCases={availableCases} checking={checking} reveal={reveal}
        hoverDoc={hoverDoc} hoverSymbol={hoverSymbol} searchQuery={searchQuery} setSearchQuery={setSearchQuery}
        openSearch={openSemanticSearch} openSearchHelp={() => openDocumentation("search")}
        close={() => { rememberInspectorScroll(); setViewerOpen(false) }} />)}
    </div>

    <footer className="statusbar">
      <div><Button className="icon-button" title="Toggle navigator" aria-label="Toggle navigator" onClick={toggleNavigator}><PanelLeft size={13} /></Button>
        <span className="footer-project"><BookOpen size={12} /> {deck.book ? deck.title : deck.filename}</span>
        {!marketplaceOpen && <button className="footer-problems" aria-label="Toggle problems" onClick={() => setProblemsOpen(!problemsOpen)}><CircleAlert size={13} /> {diagnostics.length}</button>}
      </div>
      <div>{saveError && <span role="status">Draft could not be saved locally</span>}
        {!marketplaceOpen && <>
          {!isDefinition && <code>Ln {cursor.line}, Col {cursor.column}</code>}<span className="footer-language">{isDefinition ? "Lean 4" : "ProofScript"}</span>
          <span className="lean-status"><span className={`status-dot ${!canCheck ? "open" : result?.status === "unavailable" ? "error" : checking ? "busy" : "done"}`} /> Lean 4</span>
        </>}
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
        <CommandItem onSelect={openMarketplace}><Store size={16} /> Browse book marketplace</CommandItem>
        <CommandItem keywords={["marketplace", "github", "catalog", "repository"]} onSelect={() => openSettings(commandLauncher.current, "marketplace")}><Store size={16} /> Configure marketplace catalog</CommandItem>
        <CommandItem disabled={!canCheck || marketplaceOpen || documentationOpen} onSelect={() => { setPalette(null); executeCheck(true) }}><Play size={16} /> Check proof <kbd>{mod} ↵</kbd></CommandItem>
        <CommandItem onSelect={() => setPalette("symbols")}><Search size={16} /> Go to symbol <kbd>{mod} P</kbd></CommandItem>
        <CommandItem onSelect={() => openSemanticSearch()}><Search size={16} /> Search proof objects</CommandItem>
        <CommandItem onSelect={() => openDocumentation()}><BookText size={16} /> Open documentation workspace</CommandItem>
        <CommandItem onSelect={() => setPalette("themes")}><Moon size={16} /> Change color theme</CommandItem>
        <CommandItem keywords={["preferences", "proof guide", "wrap", "inspector"]} onSelect={() => openSettings(commandLauncher.current)}><Settings2 size={16} /> Open settings</CommandItem>
        <CommandItem keywords={["spacing", "density", "padding", "corners"]} onSelect={() => openSettings(commandLauncher.current, "appearance")}><Settings2 size={16} /> Customize appearance</CommandItem>
        <CommandItem keywords={["docs", "help", "reference", "keywords"]} onSelect={() => setPalette("docs")}><BookOpen size={16} /> ProofScript documentation</CommandItem>
        <CommandItem disabled={isDefinition || activeTab !== "proof"} onSelect={() => setPalette("language")}><Braces size={16} /> Insert proof step</CommandItem>
        <CommandItem keywords={["learn", "tutorial", "academy"]} onSelect={() => loadBundledDeck(naturalNumbersDeck)}><BookOpen size={16} /> Open Natural Numbers deck</CommandItem>
        <CommandItem keywords={["book", "sets", "continuity", "topological"]} onSelect={() => loadBundledDeck(topologyDeck)}><BookOpen size={16} /> Open Point-set topology</CommandItem>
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
