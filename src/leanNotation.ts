import builtin from "../kernel/src/latex.json"
import type { Deck } from "./deck"

type Template = { arity: number; tex: string; infix?: boolean }
export type MathNotation = Readonly<Record<string, Template>>
const symbols: Readonly<Record<string, string>> = builtin.symbols
const functions: MathNotation = builtin.functions

export function deckNotation(deck: Deck): MathNotation {
  const definitions: Record<string, Template> = { ...functions }
  for (const entry of deck.entries) {
    if (entry.kind !== "definition" || !entry.notation) continue
    const slots = new Set(entry.notation.match(/\$[1-8]\b/g))
    if (!slots.size || Array.from({ length: slots.size }, (_, i) => "$" + (i + 1)).some((slot) => !slots.has(slot))) continue
    definitions["prooflab_" + entry.id] = { arity: slots.size, tex: entry.notation, infix: true }
  }
  return definitions
}

const identifier = /^[\p{L}_][\p{L}\p{N}_']*(?:\.[\p{L}_][\p{L}\p{N}_']*)*$/u
const bindingOperator = /^(?:[+\-−*/%÷×⊕⊗^¬]|\^\s*\d+)$/

function renderToken(token: string) {
  if (Object.hasOwn(symbols, token)) return symbols[token]
  if (token.startsWith("^") && token.length > 1) return "^{" + token.slice(1).trim() + "}"
  if (/^\d+\s*\//.test(token)) {
    const [numerator, denominator] = token.split("/").map((part) => part.trim())
    return "\\frac{" + numerator + "}{" + denominator + "}"
  }
  if (identifier.test(token) && /^[A-Za-z_][\s\S]/.test(token)) {
    return "\\operatorname{" + token.replaceAll("_", "\\_") + "}"
  }
  return "#%&_{}$\\".includes(token) ? "\\" + token : token
}

function instantiate(template: Template, args: string[]) {
  return template.tex.replace(/\$([1-8])\b/g, (_, slot: string) => args[Number(slot) - 1])
}

export function formatLeanMath(text: string, notation: MathNotation = functions): string {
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
        const tex = instantiate(template, args)
        return withSuccessors({ tex, end: next, infix: template.infix }, end)
      }
    }

    const suffix = /^(.*?)(\.succ)+$/.exec(token)
    if (suffix && suffix[1] !== "Nat") {
      const count = (token.length - suffix[1].length) / ".succ".length
      let tex = renderToken(suffix[1])
      for (let i = 0; i < count; i++) tex = instantiate(functions["Nat.succ"], [tex])
      return withSuccessors({ tex, end: start + 1 }, end)
    }
    return withSuccessors({ tex: renderToken(token), end: start + 1 }, end)
  }

  function withSuccessors(initial: Atom, end: number): Atom {
    let current = initial
    while (current.end + 1 < end && tokens[current.end] === "." && /^succ(?:\.succ)*$/.test(tokens[current.end + 1])) {
      let tex = current.ungrouped ?? current.tex
      for (const _ of tokens[current.end + 1].split(".")) tex = instantiate(functions["Nat.succ"], [tex])
      current = { tex, end: current.end + 2 }
    }
    return current
  }

  function span(start: number, end: number, depth: number): string {
    const rendered: string[] = []
    for (let i = start; i < end;) {
      const item = atom(i, end, depth)
      const tex = item?.tex ?? renderToken(tokens[i])
      const needsGrouping = item?.infix && ((i > start && bindingOperator.test(tokens[i - 1]))
        || (item.end < end && bindingOperator.test(tokens[item.end])))
      rendered.push(needsGrouping ? "(" + tex + ")" : tex)
      i = item?.end ?? i + 1
    }
    return rendered.join(" ")
  }

  return span(0, tokens.length, 0)
}
