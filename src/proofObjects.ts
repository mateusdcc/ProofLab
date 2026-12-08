export const proofObjects = {
  forall_quantification: { label: "Universal quantification", lean: "∀ / Π", aliases: ["forall", "universal", "∀"] },
  exists_quantification: { label: "Existential quantification", lean: "Exists", aliases: ["exists", "existential", "∃"] },
  implication: { label: "Implication", lean: "→", aliases: ["implies", "→"] },
  conjunction: { label: "Conjunction", lean: "And", aliases: ["and", "∧"] },
  disjunction: { label: "Disjunction", lean: "Or", aliases: ["or", "∨"] },
  equivalence: { label: "Equivalence", lean: "Iff", aliases: ["iff", "↔"] },
  negation: { label: "Negation", lean: "Not", aliases: ["not", "¬"] },
  equality: { label: "Equality", lean: "Eq", aliases: ["equal", "="] },
  inequality: { label: "Inequality", lean: "LT / LE / Ne", aliases: ["order", "≤", "<", "≠"] },
  atomized: { label: "Atomic proposition", lean: "Prop", aliases: ["atomic", "predicate"] },
  function: { label: "Function type", lean: "Π / →", aliases: ["function_type"] },
  sort: { label: "Sort", lean: "Sort", aliases: ["type", "prop"] },
  closed: { label: "Closed goal", lean: "", aliases: ["solved", "done", "∅"] },
} as const

export type ObjectName = keyof typeof proofObjects
const delimiters = new Map([["(", ")"], ["[", "]"], ["{", "}"], ["⟨", "⟩"], ["⦃", "⦄"]])
const rightDelimiters = new Set(delimiters.values())

function topLevel(text: string): ReadonlySet<number> {
  const stack: string[] = []
  const positions = new Set<number>()
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (!stack.length) positions.add(i)
    const close = delimiters.get(ch)
    if (close) stack.push(close)
    else if (rightDelimiters.has(ch)) {
      if (stack.at(-1) !== ch) return new Set()
      stack.pop()
    }
  }
  return stack.length ? new Set() : positions
}

function ungroup(text: string) {
  let value = text.trim()
  while (value.startsWith("(") && value.endsWith(")") && topLevel(value).size === 1) {
    value = value.slice(1, -1).trim()
  }
  return value
}

export function splitObject(text: string, operator: string) {
  for (const i of topLevel(text)) {
    if (text.startsWith(operator, i)) return [text.slice(0, i).trim(), text.slice(i + operator.length).trim()] as const
  }
  return undefined
}

export function quantified(text: string) {
  const value = ungroup(text)
  if (!/^[∀∃]/u.test(value)) return undefined
  const parts = splitObject(value.slice(1), ",")
  if (!parts) return undefined
  const [binder, body] = parts
  const declaration = splitObject(ungroup(binder), ":")
  // Preserve the remaining binder when Lean groups several variables together.
  const names = (declaration?.[0] ?? ungroup(binder)).split(/\s+/)
  const [variable, ...rest] = names
  const type = declaration?.[1]
  return { variable, type, body: rest.length ? value[0] + " " + rest.join(" ") + (type ? " : " + type : "") + ", " + body : body }
}

export function objectOf(text: string, leanShape?: string): ObjectName | undefined {
  const value = ungroup(text)
  if (!value) return undefined
  const shapes: Partial<Record<string, ObjectName>> = {
    forall: "forall_quantification", exists: "exists_quantification", implication: "implication",
    iff: "equivalence", and: "conjunction", or: "disjunction", negation: "negation", equality: "equality",
  }
  if (leanShape && Object.hasOwn(shapes, leanShape)) return shapes[leanShape]
  if (/^(?:Prop|Type(?:\s+\S+)?|Sort(?:\s+\S+)?)$/u.test(value)) return "sort"
  if (value.startsWith("∀")) return "forall_quantification"
  if (value.startsWith("∃")) return "exists_quantification"
  for (const [operator, kind] of [
    ["↔", "equivalence"], ["→", "implication"], ["->", "implication"], ["∨", "disjunction"], ["∧", "conjunction"],
    ["≠", "inequality"], ["≤", "inequality"], ["≥", "inequality"], ["<", "inequality"], [">", "inequality"], ["=", "equality"],
  ] as const) {
    const parts = splitObject(value, operator)
    if (!parts) continue
    if (kind === "implication" && /\b(?:Prop|Type|Sort)(?:\s+\S+)?$/u.test(parts[1])) return "function"
    return kind
  }
  if (value.startsWith("¬")) return "negation"
  return "atomized"
}

export function objectName(word: string): ObjectName | "any" | undefined {
  const key = word.toLowerCase().trim().replaceAll(/\s+/g, "_")
  if (key === "any" || key === "*") return "any"
  return (Object.keys(proofObjects) as ObjectName[]).find((name) =>
    name === key || proofObjects[name].aliases.some((alias) => alias === key))
}
