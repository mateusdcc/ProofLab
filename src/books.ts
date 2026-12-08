import { invoke, isTauri } from "@tauri-apps/api/core"
import { stringify } from "smol-toml"
import { parseDeck, stored, type Deck, type Entry, type Proofs } from "./deck"

export const marketplaceRepository = "mateusdcc/prooflab-marketplace"
const libraryKey = "prooflab.book-library.v1"
const progressKey = "prooflab.book-progress.v1"
const bookId = /^[a-z][a-z0-9-]{0,63}$/
const repoName = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/
const pinnedRef = /^[0-9a-f]{40}$/
const deckPath = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.toml$/

export type BookLink = { id: string; repository: string; ref: string }
export type BookManifest = {
  schemaVersion: 1
  id: string
  title: string
  description: string
  deck: string
  requires: string[]
  runtime?: "mathlib"
}
export type ListedBook = BookLink & { manifest?: BookManifest; error?: string }
export type AvailableBook = BookLink & { manifest: BookManifest }
export type InstalledBook = AvailableBook & { source: string }
export type BookLibrary = Record<string, InstalledBook>
export type BookSession = { proofs: Proofs; verified: string[]; active?: string }
type SavedBookSession = BookSession & { revision: string }
type Progress = Record<string, SavedBookSession>
type BookContext = {
  id: string
  revision: string
  runtime?: "mathlib"
  owners: Record<string, string>
  books: Record<string, { title: string; revision: string }>
}
export type ReadingDeck = Deck & { book?: BookContext }

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object.")
  return value as Record<string, unknown>
}

export function parseBookCatalog(value: unknown): BookLink[] {
  const catalog = object(value)
  if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.books) || catalog.books.length > 250) {
    throw new Error("The catalog needs schemaVersion 1 and a books array with at most 250 entries.")
  }
  const seen = new Set<string>()
  return catalog.books.map((value: unknown) => {
    const { id, repository, ref } = object(value)
    if (typeof id !== "string" || !bookId.test(id) || seen.has(id)) throw new Error("Every book in the catalog needs a unique book ID.")
    if (typeof repository !== "string" || !repoName.test(repository) || /\/\.{1,2}$/.test(repository)
      || typeof ref !== "string" || !pinnedRef.test(ref)) {
      throw new Error(`Book ${id} needs a GitHub repository and a 40-character commit SHA.`)
    }
    seen.add(id)
    return { id, repository, ref }
  })
}

export function parseBookManifest(value: unknown, expectedId: string): BookManifest {
  const { schemaVersion, id, title, description, deck, requires, runtime } = object(value)
  if (schemaVersion !== 1 || id !== expectedId || typeof title !== "string" || !title.trim() || title.length > 200
    || typeof description !== "string" || description.length > 10_000
    || typeof deck !== "string" || deck.length > 200 || !deckPath.test(deck)
    || !Array.isArray(requires) || requires.some((item) => typeof item !== "string" || !bookId.test(item))
    || new Set(requires).size !== requires.length
    || (runtime !== undefined && runtime !== "mathlib")) {
    throw new Error(`The manifest for ${expectedId} is invalid or uses an unsupported book format.`)
  }
  return { schemaVersion, id, title, description, deck, requires, runtime }
}

async function githubFile(repository: string, ref: string, path: string): Promise<string> {
  if (isTauri()) return invoke("read_book_file", { repository, gitRef: ref, path })
  const response = await fetch("/api/books/github", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ repository, ref, path }),
  })
  if (!response.ok) throw new Error((await response.text()) || "The GitHub catalog could not be read.")
  return response.text()
}

export async function fetchBookCatalog(): Promise<ListedBook[]> {
  const links = parseBookCatalog(JSON.parse(await githubFile(marketplaceRepository, "main", "catalog.json")))
  const listed: ListedBook[] = []
  for (let index = 0; index < links.length; index += 8) {
    const batch = await Promise.all(links.slice(index, index + 8).map(async (link): Promise<ListedBook> => {
      try {
        const manifest = parseBookManifest(JSON.parse(await githubFile(link.repository, link.ref, "book.json")), link.id)
        return { ...link, manifest }
      } catch (problem) {
        return { ...link, error: errorMessage(problem) }
      }
    }))
    listed.push(...batch)
  }
  return listed
}

export function errorMessage(problem: unknown) {
  return problem instanceof Error ? problem.message : String(problem)
}

export function resolveBooks<T extends ListedBook>(root: string, lookup: (id: string) => T | undefined): (T & AvailableBook)[] {
  const active = new Set<string>()
  const done = new Set<string>()
  const ordered: (T & AvailableBook)[] = []
  function visit(id: string, requiredBy?: string) {
    if (done.has(id)) return
    if (active.has(id)) throw new Error(`Circular book requirements: ${[...active, id].join(" → ")}.`)
    const book = lookup(id)
    if (!book?.manifest) {
      throw new Error(requiredBy
        ? `${requiredBy} requires ${id}. ${book?.error ?? "That book is missing."}`
        : book?.error ?? `Book ${id} is missing.`)
    }
    active.add(id)
    for (const requirement of book.manifest.requires) visit(requirement, book.manifest.title)
    active.delete(id)
    done.add(id)
    ordered.push({ ...book, manifest: book.manifest })
  }
  visit(root)
  return ordered
}

export function loadBookLibrary(): BookLibrary {
  const saved = stored<{ books?: BookLibrary; schemaVersion?: number } | null>(libraryKey, null)
  return saved?.schemaVersion === 1 && saved.books && typeof saved.books === "object" && !Array.isArray(saved.books)
    ? saved.books : {}
}

function installedBooks(library: BookLibrary, id: string) {
  return resolveBooks(id, (name) => Object.hasOwn(library, name) ? library[name] : undefined)
}

function revision(books: InstalledBook[]) {
  return books.map(({ id, repository, ref }) => `${id}:${repository}@${ref}`).join("/")
}

export function composeBook(library: BookLibrary, id: string): ReadingDeck {
  const books = installedBooks(library, id)
  const root = books[books.length - 1]
  const owners: Record<string, string> = Object.create(null)
  const context: BookContext["books"] = Object.create(null)
  const entries: Entry[] = []
  const runtime = books.some((book) => book.manifest.runtime === "mathlib") ? "mathlib" : undefined

  for (const book of books) {
    const raw = parseDeck(book.source, book.manifest.deck)
    context[book.id] = { title: book.manifest.title, revision: revision(installedBooks(library, book.id)) }
    for (const entry of raw.entries) {
      if (Object.hasOwn(owners, entry.id)) {
        throw new Error(`Duplicate symbol [${entry.id}] in ${context[owners[entry.id]].title} and ${book.manifest.title}.`)
      }
      owners[entry.id] = book.id
      entries.push(entry)
    }
  }

  const source = stringify({ title: root.manifest.title, ...(runtime ? { runtime } : {}), entries })
  return {
    ...parseDeck(source, root.manifest.deck), key: `book:${id}`,
    book: { id, owners, books: context, revision: revision(books), runtime },
  }
}

export function installPlan(id: string, catalog: ListedBook[], library: BookLibrary) {
  const listed = new Map(catalog.map((book) => [book.id, book]))
  return resolveBooks(id, (name) => {
    const link = listed.get(name)
    const installed = Object.hasOwn(library, name) ? library[name] : undefined
    if (!link || (!link.manifest && sameEdition(link, installed))) return installed
    return link
  })
}

export function sameEdition(a: BookLink | undefined, b: BookLink | undefined) {
  return !!(a && b && a.repository === b.repository && a.ref === b.ref)
}

export async function installBook(id: string, catalog: ListedBook[]) {
  const library = loadBookLibrary()
  const plan = installPlan(id, catalog, library)
  const editions = await Promise.all(plan.map(async (book): Promise<InstalledBook> => {
    const local = Object.hasOwn(library, book.id) ? library[book.id] : undefined
    if (local && sameEdition(local, book)) return local
    const source = await githubFile(book.repository, book.ref, book.manifest.deck)
    parseDeck(source, book.manifest.deck)
    return { ...book, source }
  }))
  const current = loadBookLibrary()
  const updated = { ...current, ...Object.fromEntries(editions.map((book) => [book.id, book])) }
  // Validate affected compositions before changing the installed library.
  const changed = new Set(editions.filter((book) => !sameEdition(current[book.id], book)).map((book) => book.id))
  for (const installed of Object.keys(updated)) {
    if (installed === id || installedBooks(updated, installed).some((book) => changed.has(book.id))) {
      composeBook(updated, installed)
    }
  }
  localStorage.setItem(libraryKey, JSON.stringify({ schemaVersion: 1, books: updated }))
  return updated
}

export function readBookSession(deck: ReadingDeck): BookSession {
  const context = deck.book
  const progress = stored<Progress>(progressKey, {})
  const proofs: Proofs = Object.create(null)
  const verified: string[] = []
  if (!context) return { proofs, verified }
  for (const entry of deck.entries) {
    const owner = context.owners[entry.id]
    const saved = progress[owner]
    if (!saved?.proofs || !Array.isArray(saved.verified)) continue
    if (Object.hasOwn(saved.proofs, entry.id)) proofs[entry.id] = saved.proofs[entry.id]
    if (saved.revision === context.books[owner].revision && saved.verified.includes(entry.id)) verified.push(entry.id)
  }
  return { proofs, verified, active: progress[context.id]?.active }
}

export function saveBookSession(deck: ReadingDeck, session: BookSession) {
  const context = deck.book
  if (!context) return
  const progress = stored<Progress>(progressKey, {})
  const changes = new Set<string>()
  const known = new Set(session.verified)
  for (const [owner, book] of Object.entries(context.books)) {
    const previous = progress[owner]
    const proofs = { ...previous?.proofs }
    const verified: string[] = []
    for (const entry of deck.entries) {
      const id = entry.id
      if (context.owners[id] !== owner) continue
      if (Object.hasOwn(session.proofs, id)) {
        if (proofs[id] !== session.proofs[id]) changes.add(owner)
        proofs[id] = session.proofs[id]
      }
      if (known.has(id)) verified.push(id)
    }
    progress[owner] = { revision: book.revision, proofs, verified, active: owner === context.id ? session.active : previous?.active }
  }
  if (changes.size) {
    const library = loadBookLibrary()
    for (const id of Object.keys(library)) {
      if (progress[id] && !Object.hasOwn(context.books, id) && installedBooks(library, id).some((book) => changes.has(book.id))) {
        progress[id].verified = []
      }
    }
  }
  localStorage.setItem(progressKey, JSON.stringify(progress))
}

export function isExercise(entry: Entry) {
  return entry.kind !== "definition" && !entry.worked && !entry.library
}
