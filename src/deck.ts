import { parse } from "smol-toml"
import { invoke, isTauri } from "@tauri-apps/api/core"
import foundations from "../examples/foundations.toml?raw"
import naturalNumbers from "../examples/natural-numbers.toml?raw"

export type Binder = { id: string; type: string }
export type Entry = {
  id: string
  title: string
  section: string
  kind: "definition" | "theorem" | "proposition"
  statement: string
  latex?: string
  worked?: boolean
  goal?: string
  signature?: string
  value?: string
  description?: string
  guidance?: string
  variables?: Binder[]
  hypotheses?: Binder[]
  proof?: string
}

export type Deck = { title: string; entries: Entry[]; source: string; filename: string; key: string }
export type Diagnostic = { line: number; severity: "error" | "warning" | "info"; source: string; message: string }
export type ProofState = { line: number; depth: number; phase: "before" | "subgoal" | "final"; text: string }
export type Subgoal = { line: number; depth: number; label: string; target: string; case?: boolean }
export type StepTrace = {
  line: number
  tactic: string
  before: string
  after: string[]
  reductions: { rule: string; expression: string }[]
  rewrites: string[]
}
export type CheckResult = {
  status: "open" | "verified" | "error" | "definition" | "unavailable"
  lean: string
  diagnostics: Diagnostic[]
  states: ProofState[]
  steps: StepTrace[]
  subgoals: Subgoal[]
  translated: number
}

export type Proofs = Record<string, string>

const idPattern = /^[A-Za-z][A-Za-z0-9_]*$/

export function parseDeck(source: string, filename: string): Deck {
  if (new TextEncoder().encode(source).length > 1_048_576) throw new Error("Exercise decks must be 1 MB or smaller.")
  const data = parse(source)
  if (typeof data.title !== "string" || !data.title.trim() || !Array.isArray(data.entries) || !data.entries.length) {
    throw new Error("The deck needs a title and at least one [[entries]] table.")
  }
  const ids = new Set<string>()
  const entries = data.entries.map((raw) => {
    const item = raw as Partial<Entry>
    if (!item || typeof item.id !== "string" || !idPattern.test(item.id) || ids.has(item.id)) {
      throw new Error("Every entry needs a unique identifier made of letters, numbers, and underscores.")
    }
    ids.add(item.id)
    if (item.kind !== "definition" && item.kind !== "proposition" && item.kind !== "theorem") {
      throw new Error(`${item.id} needs a kind of definition, theorem, or proposition.`)
    }
    if (typeof item.title !== "string" || !item.title.trim() || typeof item.statement !== "string" || !item.statement.trim()) {
      throw new Error(`${item.id} needs a title and a statement.`)
    }
    if (item.kind === "definition" ? typeof item.signature !== "string" || typeof item.value !== "string" : typeof item.goal !== "string") {
      throw new Error(`${item.id} needs ${item.kind === "definition" ? "a signature and a value" : "a goal"}.`)
    }
    if (item.section !== undefined && typeof item.section !== "string"
      || item.description !== undefined && typeof item.description !== "string"
      || item.guidance !== undefined && typeof item.guidance !== "string"
      || item.proof !== undefined && typeof item.proof !== "string"
      || item.latex !== undefined && typeof item.latex !== "string"
      || item.worked !== undefined && typeof item.worked !== "boolean") {
      throw new Error(`${item.id} has invalid entry metadata.`)
    }
    for (const binders of [item.variables, item.hypotheses]) {
      if (binders !== undefined && (!Array.isArray(binders) || binders.some((binder) =>
        !binder || typeof binder.id !== "string" || !idPattern.test(binder.id) || typeof binder.type !== "string"))) {
        throw new Error(`${item.id} has invalid variables or hypotheses.`)
      }
    }
    return { ...item, section: item.section?.trim() || data.title } as Entry
  })
  let hash = 2166136261
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619)
  return { title: data.title, entries, source, filename, key: (hash >>> 0).toString(36) }
}

export const previousFoundationsKey = "mb8ux6"
const bundled = parseDeck(foundations, "foundations.toml")
export const starterDeck: Deck = { ...bundled, key: "foundations" }
const naturalNumbersSource = parseDeck(naturalNumbers, "natural-numbers.toml")
export const naturalNumbersDeck: Deck = { ...naturalNumbersSource, key: "natural-numbers" }

export function openDeckSource(source: string, filename: string) {
  const parsed = parseDeck(source, filename)
  if (parsed.key === naturalNumbersSource.key) return naturalNumbersDeck
  return parsed.key === bundled.key || (filename === bundled.filename && parsed.key === previousFoundationsKey)
    ? starterDeck : parsed
}

export function stored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value === null ? fallback : JSON.parse(value) as T
  } catch {
    return fallback
  }
}

async function kernelRequest<T>(command: string, route: string, request: object): Promise<T> {
  if (isTauri()) return invoke<T>(command, { request })
  let response: Response
  try {
    response = await fetch(`/api/${route}`, { method: "POST", body: JSON.stringify(request), headers: { "Content-Type": "application/json" } })
  } catch {
    throw new Error("Open the desktop app or run the local development server to check proofs.")
  }
  if (!response.ok) throw new Error(await response.text())
  return await response.json() as T
}

export function checkProof(deck: Deck, entry: Entry, proof: string, proofs: Proofs, useModel: boolean) {
  return kernelRequest<CheckResult>("check_proof", "check", { deck: deck.source, active: entry.id, proof, proofs, use_model: useModel })
}

export function suggestProofLine(deck: Deck, entry: Entry, proof: string, proofs: Proofs, indent: number, following: string) {
  return kernelRequest<string | null>("inline_completion", "inline", { deck: deck.source, active: entry.id, proof, proofs, indent, following })
}

export function readableMath(term: string) {
  return term.replace(/(\d)\s*\*\s*(?=\p{L})/gu, "$1")
    .replace(/\b1\s*\/\s*2\b/g, "½").replace(/\bRat\b/g, "ℚ")
    .replace(/\bInt\b/g, "ℤ").replace(/\bNat\b/g, "ℕ")
}
