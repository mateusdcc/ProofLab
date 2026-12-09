import { parse } from "smol-toml"
import { invoke, isTauri } from "@tauri-apps/api/core"
import foundations from "../examples/foundations.toml?raw"
import naturalNumbers from "../examples/natural-numbers.toml?raw"
import topology from "../books/topology/book.toml?raw"

export type Binder = { id: string; type: string }
export type Entry = {
  id: string
  title: string
  section: string
  kind: "definition" | "theorem" | "proposition"
  statement: string
  latex?: string
  notation?: string
  symbol?: string
  worked?: boolean
  library?: boolean
  goal?: string
  signature?: string
  value?: string
  description?: string
  parameter_docs?: Record<string, string>
  usage?: string
  usage_note?: string
  guidance?: string
  variables?: Binder[]
  hypotheses?: Binder[]
  proof?: string
}

export type Deck = { title: string; entries: Entry[]; source: string; filename: string; key: string; runtime?: "mathlib" }
export type Diagnostic = { line: number; severity: "error" | "warning" | "info"; source: string; message: string }
export type ProofState = { line: number; depth: number; phase: "before" | "subgoal" | "final"; text: string }
export type Subgoal = { line: number; depth: number; label: string; target: string; case?: boolean; end_line?: number; closed?: boolean | null }
export type StepTrace = {
  line: number
  tactic: string
  before: string
  after: string[]
  goal_shapes?: string[]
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
  const symbols = new Set<string>()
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
      || item.usage !== undefined && typeof item.usage !== "string"
      || item.usage_note !== undefined && typeof item.usage_note !== "string"
      || item.parameter_docs !== undefined && (!item.parameter_docs || typeof item.parameter_docs !== "object"
        || Array.isArray(item.parameter_docs) || Object.values(item.parameter_docs).some((note) => typeof note !== "string"))
      || item.guidance !== undefined && typeof item.guidance !== "string"
      || item.proof !== undefined && typeof item.proof !== "string"
      || item.latex !== undefined && typeof item.latex !== "string"
      || item.notation !== undefined && (item.kind !== "definition" || typeof item.notation !== "string")
      || item.symbol !== undefined && (item.kind !== "definition" || typeof item.symbol !== "string"
        || !/^[A-Z][A-Za-z0-9_]*$/.test(item.symbol) || symbols.has(item.symbol))
      || item.worked !== undefined && typeof item.worked !== "boolean"
      || item.library !== undefined && typeof item.library !== "boolean") {
      throw new Error(`${item.id} has invalid entry metadata.`)
    }
    for (const binders of [item.variables, item.hypotheses]) {
      if (binders !== undefined && (!Array.isArray(binders) || binders.some((binder) =>
        !binder || typeof binder.id !== "string" || !idPattern.test(binder.id) || typeof binder.type !== "string"))) {
        throw new Error(`${item.id} has invalid variables or hypotheses.`)
      }
    }
    if (item.symbol) symbols.add(item.symbol)
    return { ...item, section: item.section?.trim() || data.title } as Entry
  })
  let hash = 2166136261
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619)
  return { title: data.title, entries, source, filename, key: (hash >>> 0).toString(36),
    runtime: data.runtime === "mathlib" ? "mathlib" : undefined }
}

export const previousFoundationsKey = "mb8ux6"
const bundled = parseDeck(foundations, "foundations.toml")
export const starterDeck: Deck = { ...bundled, key: "foundations" }
const naturalNumbersSource = parseDeck(naturalNumbers, "natural-numbers.toml")
export const naturalNumbersDeck: Deck = { ...naturalNumbersSource, key: "natural-numbers" }
const topologySource = parseDeck(topology, "point-set-topology.toml")
export const topologyDeck: Deck = { ...topologySource, key: "point-set-topology" }
export const bundledDecks = [starterDeck, naturalNumbersDeck, topologyDeck]

export function openDeckSource(source: string, filename: string) {
  const parsed = parseDeck(source, filename)
  if (parsed.key === naturalNumbersSource.key) return naturalNumbersDeck
  if (parsed.key === topologySource.key) return topologyDeck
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

export function checkProof(deck: Deck, entry: Entry, proof: string, proofs: Proofs, useModel: boolean, liveGoals = false) {
  return kernelRequest<CheckResult>("check_proof", "check", { deck: deck.source, active: entry.id, proof, proofs, use_model: useModel, live_goals: liveGoals })
}

export type LeanDeclaration = {
  name: string
  signature: string
  summary: string | null
  parameters: { name: string; type: string; role: string }[]
  result: string
}
export type ArgumentSuggestions = { from: number; items: { label: string; insert: string; detail: string; declaration?: LeanDeclaration }[] }

export function completeArguments(deck: Deck, entry: Entry, request: {
  before: string; proof?: string; proofs?: Proofs; lookup?: boolean; context?: Binder[]; targets?: string[]; case_names?: string[]; goal_shape?: string
}) {
  return kernelRequest<ArgumentSuggestions | null>("complete_arguments", "arguments", {
    deck: deck.source, active: entry.id, ...request,
  })
}

export function readableMath(term: string) {
  return term.replace(/(\d)\s*\*\s*(?=\p{L})/gu, "$1")
    .replace(/\b1\s*\/\s*2\b/g, "½").replace(/\bRat\b/g, "ℚ")
    .replace(/\bInt\b/g, "ℤ").replace(/\bNat\b/g, "ℕ")
}
