import { useEffect, useMemo, useState } from "react"
import { BookOpen, Check, ChevronDown, CircleAlert, Download, GitCommit, Library, RefreshCw, Search, Store } from "lucide-react"
import { naturalNumbersDeck, starterDeck, type Deck } from "../deck"
import {
  composeBook, errorMessage, fetchBookCatalog, installBook, installPlan, isExercise,
  readBookSession, sameEdition, type BookLibrary, type ListedBook, type ReadingDeck,
} from "../books"
import { Button } from "./ui/workspace"
import "./BookMarketplace.css"

export function BookSwitcher({ deck, library, recentImport, onSelect, onImport, onMarketplace }: {
  deck: ReadingDeck
  library: BookLibrary
  recentImport: Deck | null
  onSelect: (value: string) => void
  onImport: () => void
  onMarketplace: () => void
}) {
  const installed = Object.values(library).sort((a, b) => a.manifest.title.localeCompare(b.manifest.title))
  const local = deck.key === recentImport?.key ? deck : recentImport
  return <div className="book-switcher">
    <BookOpen size={15} />
    <select aria-label="Switch book" title={deck.title} value={deck.key} onChange={(event) => {
      const selection = event.currentTarget.value
      if (selection === "marketplace" || selection === "import") {
        event.currentTarget.value = deck.key
        if (selection === "marketplace") onMarketplace()
        else onImport()
      } else onSelect(selection)
    }}>
      {!!installed.length && <optgroup label="Installed books">
        {installed.map((book) => <option key={book.id} value={`book:${book.id}`}>{book.manifest.title}</option>)}
      </optgroup>}
      <optgroup label="Built-in decks">
        <option value={starterDeck.key}>{starterDeck.title}</option>
        <option value={naturalNumbersDeck.key}>{naturalNumbersDeck.title}</option>
      </optgroup>
      {local && local.key !== starterDeck.key && local.key !== naturalNumbersDeck.key && <option value={local.key}>{local.title}</option>}
      <option value="marketplace">Browse marketplace…</option>
      <option value="import">Open a TOML file…</option>
    </select>
    <ChevronDown size={13} />
  </div>
}

export function BookMarketplace({ repository, library, onLibraryChange, onOpen }: {
  repository: string
  library: BookLibrary
  onLibraryChange: (library: BookLibrary) => void
  onOpen: (id: string) => void
}) {
  const [catalog, setCatalog] = useState<ListedBook[]>([])
  const [pane, setPane] = useState<"browse" | "installed">("browse")
  const [query, setQuery] = useState("")
  const [selected, setSelected] = useState<string>()
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [installing, setInstalling] = useState<string>()
  const [feedback, setFeedback] = useState("")
  const [installError, setInstallError] = useState("")

  useEffect(() => {
    let active = true
    fetchBookCatalog(repository).then((books) => { if (active) setCatalog(books) }).catch((reason: unknown) => {
      if (active) setError(errorMessage(reason))
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [repository, revision])

  const installedBooks = useMemo(() => Object.values(library).sort((a, b) => a.manifest.title.localeCompare(b.manifest.title)), [library])
  const byId = new Map(catalog.map((book) => [book.id, book]))
  const list: ListedBook[] = (pane === "installed" ? installedBooks : catalog).filter((book) =>
    [book.id, book.manifest?.title, book.manifest?.description].some((part) => part?.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())))
  const active = list.find((book) => book.id === selected) ?? list[0]
  const installed = active && Object.hasOwn(library, active.id) ? library[active.id] : undefined
  const local = installed?.repository === active?.repository ? installed : undefined
  const listed = active ? byId.get(active.id) : undefined
  const release = listed?.repository === active?.repository ? listed ?? active : active
  const manifest = active?.manifest ?? local?.manifest
  const plan = useMemo(() => {
    if (!release) return { ordered: [], message: "" }
    try { return { ordered: installPlan(release.id, catalog, library), message: "" } }
    catch (reason) { return { ordered: [], message: errorMessage(reason) } }
  }, [catalog, library, release])
  const changes = plan.ordered.filter((book) => !sameEdition(library[book.id], book))
  const progress = useMemo(() => {
    const values: Record<string, { verified: number; total: number }> = Object.create(null)
    for (const book of installedBooks) {
      try {
        const deck = composeBook(library, book.id)
        const checked = new Set(readBookSession(deck).verified)
        const exercises = deck.entries.filter((entry) => deck.book?.owners[entry.id] === book.id && isExercise(entry))
        values[book.id] = { verified: exercises.filter((entry) => checked.has(entry.id)).length, total: exercises.length }
      } catch { /* A repaired catalog can be installed from the same view. */ }
    }
    return values
  }, [installedBooks, library])

  function refresh() {
    setError("")
    setInstallError("")
    setLoading(true)
    setRevision((current) => current + 1)
  }

  async function install() {
    if (!release) return
    setInstalling(release.id)
    setFeedback("")
    setInstallError("")
    try {
      const updated = await installBook(release.id, catalog)
      onLibraryChange(updated)
      setFeedback(`${updated[release.id].manifest.title} is ready to open.`)
    } catch (reason) {
      setInstallError(errorMessage(reason))
    } finally {
      setInstalling(undefined)
    }
  }

  return <section className="marketplace-page" aria-label="Book marketplace">
    <header className="marketplace-header">
      <div><h1>Marketplace</h1><p>Find a proof book and see the definitions and results it builds on.</p></div>
      <Button variant="outline" onClick={refresh} disabled={loading} title="Refresh GitHub catalog"><RefreshCw size={14} /> Refresh</Button>
    </header>
    <div className="marketplace-filters">
      <div className="marketplace-toggle" aria-label="Book collection">
        <Button variant={pane === "browse" ? "default" : "ghost"} aria-pressed={pane === "browse"}
          onClick={() => { setPane("browse"); setSelected(undefined) }}><Store size={14} /> Browse</Button>
        <Button variant={pane === "installed" ? "default" : "ghost"} aria-pressed={pane === "installed"}
          onClick={() => { setPane("installed"); setSelected(undefined) }}><Library size={14} /> Installed · {installedBooks.length}</Button>
      </div>
      <label className="marketplace-search"><Search size={15} /><input aria-label="Search books" value={query}
        onChange={(event) => setQuery(event.currentTarget.value)} placeholder="Search books…" /></label>
    </div>
    {!!error && <p className="marketplace-note" role="alert"><CircleAlert size={15} /> {error}</p>}
    {!!feedback && <p className="marketplace-note ready" role="status"><Check size={15} /> {feedback}</p>}
    {!!installError && <p className="marketplace-note" role="alert"><CircleAlert size={15} /> {installError}</p>}
    <div className="marketplace-grid">
      <div className="marketplace-list" aria-label={pane === "browse" ? "Available books" : "Installed books"}>
        {!list.length && <p className="marketplace-empty">{loading && pane === "browse" ? "Reading the GitHub catalog…"
          : query ? "No books match your search." : pane === "installed" ? "Installed books will appear here." : "No books are available."}</p>}
        {list.map((book) => <button key={book.id} className="marketplace-row" aria-pressed={active?.id === book.id}
          onClick={() => { setSelected(book.id); setInstallError(""); setFeedback("") }}>
          <BookOpen size={17} />
          <span><strong>{book.manifest?.title ?? book.id}</strong>
            <small>{Object.hasOwn(progress, book.id) ? `${progress[book.id].verified} of ${progress[book.id].total} exercises solved`
              : book.manifest?.requires.length ? `Requires ${book.manifest.requires.length} ${book.manifest.requires.length === 1 ? "book" : "books"}`
                : book.error ? "Unavailable" : "No prerequisites"}</small></span>
          {Object.hasOwn(library, book.id) && <Check size={15} className="done-text" aria-label="Installed" />}
        </button>)}
      </div>
      {active && <section className="marketplace-detail" aria-label="Selected book">
        <header><BookOpen size={22} /><h2>{manifest?.title ?? active.id}</h2></header>
        {manifest && <p>{manifest.description}</p>}
        {!!plan.message && <p className="marketplace-note" role="status"><CircleAlert size={15} /> {plan.message}</p>}
        {!!plan.ordered.length && <div className="marketplace-requirements">
          <h3>Prerequisites</h3>
          {plan.ordered.length === 1 ? <p>No other books are required.</p>
            : <ul>{plan.ordered.slice(0, -1).map((book) => <li key={book.id}>
              <span>{book.manifest.title}</span>
              <small>{!sameEdition(library[book.id], book) ? Object.hasOwn(library, book.id) ? "Update with book" : "Install with book"
                : Object.hasOwn(progress, book.id) ? `${progress[book.id].verified}/${progress[book.id].total} solved` : "Installed"}</small>
            </li>)}</ul>}
          {plan.ordered.some((book) => book.manifest.runtime === "mathlib") && <p>Requires the Mathlib runtime for Lean.</p>}
        </div>}
        <div className="marketplace-actions">
          {local && <Button variant={changes.length > 0 ? "outline" : "default"} onClick={() => onOpen(active.id)}>
            <BookOpen size={15} /> Open book
          </Button>}
          {changes.length > 0 && <Button variant="default" onClick={() => void install()} disabled={!!installing}>
            <Download size={15} /> {installing === active.id ? "Installing…" : local ? "Update book" : "Install book"}
          </Button>}
        </div>
        <div className="marketplace-source" title={release?.ref ?? active.ref}>
          <GitCommit size={13} /> <code>{(release ?? active).repository} · {(release?.ref ?? active.ref).slice(0, 8)}</code>
        </div>
      </section>}
    </div>
    <footer className="marketplace-footer"><span>GitHub catalog</span> <code>{repository}</code></footer>
  </section>
}
