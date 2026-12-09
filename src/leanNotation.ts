import builtin from "../kernel/src/latex.json"
import type { Deck } from "./deck"

type Template = { arity: number; tex: string; infix?: boolean; lean?: string }
export type MathNotation = Readonly<Record<string, Template>>
const symbols: Readonly<Record<string, string>> = {
  ...builtin.symbols,
  "Γ": "\\Gamma", "Π": "\\Pi", "⇒": "\\Longrightarrow", "≡": "\\equiv",
  "∅": "\\varnothing", "′": "^\\prime", "|": "\\mid",
}
const functions: MathNotation = builtin.functions

export function deckNotation(deck: Deck): MathNotation {
  const definitions: Record<string, Template> = { ...functions }
  for (const entry of deck.entries) {
    if (entry.kind !== "definition" || !entry.notation) continue
    const slots = new Set(entry.notation.match(/\$[1-8]\b/g))
    if (!slots.size || Array.from({ length: slots.size }, (_, i) => "$" + (i + 1)).some((slot) => !slots.has(slot))) continue
    const lean = "prooflab_" + entry.id
    definitions[lean] = { arity: slots.size, tex: entry.notation, infix: true }
    if (entry.symbol) definitions[entry.symbol] = { ...definitions[lean], lean }
  }
  return definitions
}

const identifier = /^[\p{L}_][\p{L}\p{N}_']*(?:\.[\p{L}_][\p{L}\p{N}_']*)*$/u
const indexedVariable = /^(\p{L})_([0-9]+)$/u
const bindingOperator = /^(?:[+\-−*/%÷×⊕⊗^¬]|\^\s*\d+)$/

function renderToken(token: string) {
  if (Object.hasOwn(symbols, token)) return symbols[token]
  if (token.startsWith("^") && token.length > 1) return "^{" + token.slice(1).trim() + "}"
  if (/^\d+\s*\//.test(token)) {
    const [numerator, denominator] = token.split("/").map((part) => part.trim())
    return "\\frac{" + numerator + "}{" + denominator + "}"
  }
  const indexed = indexedVariable.exec(token)
  if (indexed) return `${indexed[1]}_{${indexed[2]}}`
  if (identifier.test(token) && /^[A-Za-z_][\s\S]/.test(token)) {
    return "\\operatorname{" + token.replaceAll("_", "\\_") + "}"
  }
  return "#%&_{}$\\".includes(token) ? "\\" + token : token
}

function instantiate(template: Template, args: string[]) {
  return template.tex.replace(/\$([1-8])\b/g, (_, slot: string) => args[Number(slot) - 1])
}

export function formatLeanMath(text: string, notation: MathNotation = functions,
  annotate = (_name: string, tex: string) => tex, bindings?: ReadonlySet<string>): string {
  const tokens = text.match(/=>|->|<=|>=|!=|\^\s*\d+|\d+\s*\/\s*\d+|\d+|[\p{L}_][\p{L}\p{N}_']*(?:\.[\p{L}_][\p{L}\p{N}_']*)*|[^\s]/gu) ?? []
  const pairs = new Map<number, number>()
  const stack: number[] = []
  tokens.forEach((token, i) => {
    if (token === "(") stack.push(i)
    if (token === ")" && stack.length) pairs.set(stack.pop()!, i)
  })
  type Atom = { tex: string; end: number; infix?: boolean; ungrouped?: string }

  function atom(start: number, end: number, depth: number): Atom | undefined {
    if (start >= end || depth > 48) return undefined
    const token = tokens[start]
    const close = pairs.get(start)
    if (close !== undefined && close < end) {
      const ungrouped = span(start + 1, close, depth + 1)
      return withSuccessors({ tex: "(" + ungrouped + ")", ungrouped, end: close + 1 }, end)
    }
    if (!identifier.test(token) && !/^\d/.test(token)) return undefined

    const template = Object.hasOwn(notation, token) ? notation[token] : undefined
    if (template) {
      const args: string[] = []
      let next = start + 1
      while (args.length < template.arity) {
        const arg = atom(next, end, depth + 1)
        if (!arg) break
        args.push(template.infix ? (arg.infix ? "(" + arg.tex + ")" : arg.tex) : arg.ungrouped ?? arg.tex)
        next = arg.end
      }
      if (args.length === template.arity) {
        const name = [template.lean ?? token, ...tokens.slice(start + 1, next)].join(" ")
        const tex = annotate(name, instantiate(template, args))
        return withSuccessors({ tex, end: next, infix: template.infix }, end)
      }
    }

    const suffix = /^(.*?)(\.succ)+$/.exec(token)
    if (suffix && suffix[1] !== "Nat") {
      const count = (token.length - suffix[1].length) / ".succ".length
      let tex = renderToken(suffix[1])
      for (let i = 0; i < count; i++) tex = annotate("Nat.succ", instantiate(functions["Nat.succ"], [tex]))
      return withSuccessors({ tex, end: start + 1 }, end)
    }
    const label = symbolSpelling(token) ?? (token.startsWith("prooflab_") || bindings?.has(token) ? token : undefined)
    const rendered = renderToken(token)
    return withSuccessors({ tex: label ? annotate(label, rendered) : rendered, end: start + 1 }, end)
  }

  function withSuccessors(initial: Atom, end: number): Atom {
    let current = initial
    while (current.end + 1 < end && tokens[current.end] === "." && /^succ(?:\.succ)*$/.test(tokens[current.end + 1])) {
      let tex = current.ungrouped ?? current.tex
      for (const _ of tokens[current.end + 1].split(".")) tex = annotate("Nat.succ", instantiate(functions["Nat.succ"], [tex]))
      current = { tex, end: current.end + 2 }
    }
    return current
  }

  function span(start: number, end: number, depth: number): string {
    const rendered: string[] = []
    for (let i = start; i < end;) {
      const item = atom(i, end, depth)
      const token = tokens[i]
      const bareName = symbolSpelling(token)
      const tex = item?.tex ?? (bareName ? annotate(bareName, renderToken(token)) : renderToken(token))
      const needsGrouping = item?.infix && ((i > start && bindingOperator.test(tokens[i - 1]))
        || (item.end < end && bindingOperator.test(tokens[item.end])))
      rendered.push(needsGrouping ? "(" + tex + ")" : tex)
      i = item?.end ?? i + 1
    }
    return rendered.join(" ")
  }

  return span(0, tokens.length, 0)
}

const leanSpelling: Record<string, string> = {
  "⊕": "⊕", "⊗": "⊗", "∧": "And (∧)", "∨": "Or (∨)", "¬": "Not (¬)", "↔": "Iff (↔)",
  "→": "Implication (→)", "⊢": "Turnstile · goal to prove", "∀": "Universal quantifier (∀)", "∃": "Exists (∃)",
  "+": "Addition (+)", "-": "Subtraction (-)", "*": "Multiplication (*)", "=": "Eq (=)",
  "×": "Product (×)", "/": "Division (/)", "≠": "Not equal (≠)", "<": "Less than (<)", ">": "Greater than (>)",
  "≤": "Less than or equal (≤)", "≥": "Greater than or equal (≥)", "∣": "Divisibility (∣)",
  "∈": "Membership (∈)", "∉": "Non-membership (∉)", "∪": "Union (∪)", "∩": "Intersection (∩)", "∅": "Empty set (∅)",
  "∑": "Finite sum (Finset.sum)", "∏": "Finite product (Finset.prod)",
  "Nat": "Nat", "ℕ": "Nat", "Int": "Int", "ℤ": "Int", "Rat": "Rat", "ℚ": "Rat",
  "True": "True", "False": "False",
}

function symbolSpelling(token: string) {
  return Object.hasOwn(leanSpelling, token) ? leanSpelling[token] : undefined
}

export function explainMath(text: string, notation?: MathNotation, latex?: string, leanSource?: string, bindings?: ReadonlySet<string>) {
  const labels: string[] = []
  function annotate(name: string, tex: string) {
    if (labels.length >= 10_000) return tex
    labels.push(name)
    return "\\prooflabsymbol{" + (labels.length - 1) + "}{" + tex + "}"
  }
  const aliases = new Map<string, string>([
    ["\\land", "And (∧)"], ["\\lor", "Or (∨)"], ["\\neg", "Not (¬)"],
    ["\\to", "Implication (→)"], ["\\forall", "Universal quantifier (∀)"], ["\\exists", "Exists (∃)"],
    ["\\le", leanSpelling["≤"]], ["\\ge", leanSpelling["≥"]], ["\\ne", leanSpelling["≠"]],
    ["\\cdot", leanSpelling["*"]], ["\\times", leanSpelling["×"]], ["\\mid", leanSpelling["∣"]],
    ["\\sum", leanSpelling["∑"]], ["\\prod", leanSpelling["∏"]],
  ])
  for (const [name, template] of Object.entries(notation ?? {})) {
    if (!name.startsWith("prooflab_")) continue
    const operator = /^\$1\s*(\\oplus|\\otimes|\\preceq)\s*\$2$/.exec(template.tex)?.[1]
    if (operator) aliases.set(operator, name)
  }
  const tex = latex === undefined ? formatLeanMath(text, notation, annotate, bindings)
    : latex.replace(/\\(?:[A-Za-z]+|[^A-Za-z])|\bS(?=\s*(?:\\left)?\()|[+=<>≠≤≥]|\b[A-Za-z_][A-Za-z0-9_']*\b/g, (token) => {
      const label = token === "S" && leanSource?.includes(".succ") ? "Nat.succ" : aliases.get(token) ?? symbolSpelling(token) ?? (bindings?.has(token) ? token : undefined)
      return label ? annotate(label, token) : token
    })
  return { tex, labels }
}

export function addMathTitles(node: HTMLElement, labels: readonly string[]) {
  for (const symbol of node.querySelectorAll<SVGElement>("svg [data-prooflab-symbol]")) {
    const label = labels[Number(symbol.dataset.prooflabSymbol)]
    if (!label) continue
    const title = document.createElementNS("http://www.w3.org/2000/svg", "title")
    title.textContent = label
    symbol.dataset.prooflabLabel = label
    symbol.prepend(title)
  }
}
