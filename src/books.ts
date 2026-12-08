import { stringify } from "smol-toml"
import { parseDeck, stored, type Deck, type Entry, type Proofs } from "./deck"
import { githubRepository } from "./bookSource"

const libraryKey = "prooflab.book-library.v1"
const progressKey = "prooflab.book-progress.v1"
const bookId = /^[a-z][a-z0-9-]{0,63}$/
const pinnedRef = /^[0-9a-f]{40}$/
const docsPath = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.md$/
const deckPath = /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.toml$/

export type BookLink = { id: string; repository: string; ref: string }
export type BookManifest = {
  schemaVersion: 1
  id: string
  title: string
  description: string
  deck: string
  docs?: string
  requires: string[]
  runtime?: "mathlib"
}
export type ListedBook = BookLink & { manifest?: BookManifest; error?: string }
export type AvailableBook = BookLink & { manifest: BookManifest }
export type InstalledBook = AvailableBook & { source: string; documentation?: string }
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
    const slug = githubRepository(repository)
    if (typeof id !== "string" || !bookId.test(id) || seen.has(id)) throw new Error("Every book in the catalog needs a unique book ID.")
    if (!slug || typeof ref !== "string" || !pinnedRef.test(ref)) {
      throw new Error(`Book ${id} needs a GitHub repository and a 40-character commit SHA.`)
    }
    seen.add(id)
    return { id, repository: slug, ref }
  })
}

export function parseBookManifest(value: unknown, expectedId: string): BookManifest {
  const { schemaVersion, id, title, description, deck, docs, requires, runtime } = object(value)
  if (schemaVersion !== 1 || id !== expectedId || typeof title !== "string" || !title.trim() || title.length > 200
    || typeof description !== "string" || description.length > 10_000
    || typeof deck !== "string" || deck.length > 200 || !deckPath.test(deck)
    || (docs !== undefined && (typeof docs !== "string" || docs.length > 200 || !docsPath.test(docs)))
    || !Array.isArray(requires) || requires.some((item) => typeof item !== "string" || !bookId.test(item))
    || new Set(requires).size !== requires.length
    || (runtime !== undefined && runtime !== "mathlib")) {
    throw new Error(`The manifest for ${expectedId} is invalid or uses an unsupported book format.`)
  }
  return { schemaVersion, id, title, description, deck, docs, requires, runtime }
}

async function githubFile(repository: string, path: string, ref?: string): Promise<string> {
  const location = ref
    ? `https://raw.githubusercontent.com/${repository}/${ref}/${path}`
    : `https://api.github.com/repos/${repository}/contents/${path}`
  const controller = new AbortController()
  const deadline = window.setTimeout(() => controller.abort(), 20_000)
  const limit = 1_048_576
  try {
    const response = await fetch(location, {
      credentials: "omit", signal: controller.signal,
      cache: ref ? "default" : "no-store",
      headers: ref ? undefined : { Accept: "application/vnd.github.raw+json" },
    })
    if (!response.ok) {
      if (response.status === 403 || response.status === 429) throw new Error("GitHub denied or rate-limited this request. Try refreshing later.")
      throw new Error(`Couldn’t read ${path} in ${repository} (HTTP ${response.status}). Check that the repository and file are public.`)
    }
    if (Number(response.headers.get("content-length")) > limit) throw new Error("Each marketplace file must be 1 MB or smaller.")
    const reader = response.body?.getReader()
    if (!reader) throw new Error("GitHub returned an empty response.")
    const decoder = new TextDecoder("utf-8", { fatal: true })
    let bytes = 0
    let text = ""
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return text + decoder.decode()
      bytes += value.length
      if (bytes > limit) {
        await reader.cancel()
        throw new Error("Each marketplace file must be 1 MB or smaller.")
      }
      text += decoder.decode(value, { stream: true })
    }
  } catch (problem) {
    if (controller.signal.aborted) throw new Error("GitHub did not respond in time. Try refreshing the marketplace.")
    throw problem
  } finally {
    window.clearTimeout(deadline)
  }
}

export async function fetchBookCatalog(repository: string): Promise<ListedBook[]> {
  const links = parseBookCatalog(JSON.parse(await githubFile(repository, "catalog.json")))
  const listed: ListedBook[] = []
  for (let index = 0; index < links.length; index += 8) {
    const batch = await Promise.all(links.slice(index, index + 8).map(async (link): Promise<ListedBook> => {
      try {
        const manifest = parseBookManifest(JSON.parse(await githubFile(link.repository, "book.json", link.ref)), link.id)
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
  const books: BookLibrary = Object.create(null)
  if (saved?.schemaVersion === 1 && saved.books && typeof saved.books === "object" && !Array.isArray(saved.books)) {
    Object.assign(books, saved.books)
  }
  return books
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
  if (!listed.has(id)) return installedBooks(library, id)
  return resolveBooks(id, (name) => {
    const link = listed.get(name)
    const installed = Object.hasOwn(library, name) ? library[name] : undefined
    if (!link) return undefined
    if (installed && !sameRepository(installed, link)) {
      throw new Error(`Book ID ${name} is already installed from ${installed.repository}. This catalog lists ${link.repository} under the same ID.`)
    }
    if (!link.manifest && sameEdition(link, installed)) return installed
    return link
  })
}

function sameRepository(a: BookLink, b: BookLink) {
  return a.repository.toLowerCase() === b.repository.toLowerCase()
}

export function sameEdition(a: BookLink | undefined, b: BookLink | undefined) {
  return !!(a && b && sameRepository(a, b) && a.ref === b.ref)
}

function proofContent(deck: ReadingDeck) {
  return JSON.stringify({
    runtime: deck.book?.runtime,
    owners: deck.book?.owners,
    entries: deck.entries.map(({ guidance: _guide, ...entry }) => entry),
  })
}

export async function installBook(id: string, catalog: ListedBook[]) {
  const library = loadBookLibrary()
  const plan = installPlan(id, catalog, library)
  const editions = await Promise.all(plan.map(async (book): Promise<InstalledBook> => {
    const local = Object.hasOwn(library, book.id) ? library[book.id] : undefined
    if (local && sameEdition(local, book)) return local
    const [source, documentation] = await Promise.all([
      githubFile(book.repository, book.manifest.deck, book.ref),
      book.manifest.docs ? githubFile(book.repository, book.manifest.docs, book.ref) : undefined,
    ])
    parseDeck(source, book.manifest.deck)
    return { ...book, source, documentation }
  }))
  const current = loadBookLibrary()
  for (const book of editions) {
    const installed = Object.hasOwn(current, book.id) ? current[book.id] : undefined
    if (installed && !sameRepository(installed, book)) {
      throw new Error(`Book ID ${book.id} is already installed from ${installed.repository}.`)
    }
  }
  const updated: BookLibrary = Object.assign(Object.create(null), current)
  for (const book of editions) updated[book.id] = book
  // Validate affected compositions before changing the installed library.
  const changed = new Set(editions.filter((book) => !sameEdition(current[book.id], book)).map((book) => book.id))
  const progress = stored<Progress>(progressKey, {})
  let migrated = false
  for (const installed of Object.keys(updated)) {
    if (installed !== id && !installedBooks(updated, installed).some((book) => changed.has(book.id))) continue
    const next = composeBook(updated, installed)
    if (!Object.hasOwn(current, installed) || !Object.hasOwn(progress, installed) || !progress[installed]?.revision) continue

    let previous: ReadingDeck
    try {
      previous = composeBook(current, installed)
    } catch {
      // A new edition can repair an older book with missing prerequisites.
      continue
    }
    const saved = progress[installed]
    if (saved.revision === previous.book?.revision && next.book?.revision && next.book.revision !== saved.revision
      && proofContent(previous) === proofContent(next)) {
      progress[installed] = { ...saved, revision: next.book.revision }
      migrated = true
    }
  }

  const previousLibrary = localStorage.getItem(libraryKey)
  localStorage.setItem(libraryKey, JSON.stringify({ schemaVersion: 1, books: updated }))
  if (migrated) {
    try {
      localStorage.setItem(progressKey, JSON.stringify(progress))
    } catch (error) {
      if (previousLibrary === null) localStorage.removeItem(libraryKey)
      else localStorage.setItem(libraryKey, previousLibrary)
      throw error
    }
  }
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
