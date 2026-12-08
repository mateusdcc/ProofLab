import type { Binder } from "./deck"
import { objectName, objectOf, quantified, splitObject, type ObjectName } from "./proofObjects"

type Scope = "goal" | "context" | "book" | "steps"
type Pattern = ObjectName | "any"
type Transition = {
  from: ObjectName
  to: Pattern
  scope: Exclude<Scope, "steps">
  title: string
  detail: string
  reference?: string
  input?: string
  output?: string
  code?: string
}
export type SearchSymbol = { id: string; type: string; premises: Binder[] }

const steps: readonly Transition[] = [
  { from: "forall_quantification", to: "any", scope: "context", title: "Specialize a universal fact", reference: "Use",
    detail: "Supply a value of the bound type. The resulting proposition is the body at that value. Supply any remaining premises separately.",
    input: "∀ x : A, P x", output: "P a" },
  { from: "forall_quantification", to: "any", scope: "goal", title: "Introduce an arbitrary value", reference: "Introduce",
    detail: "Name a value of the bound type and prove the body for that arbitrary value.", input: "∀ x : A, P x", output: "a : A ⊢ P a" },
  { from: "exists_quantification", to: "any", scope: "goal", title: "Choose a witness", reference: "Witness",
    detail: "Give a term of the bound type. The goal becomes the predicate applied to that term.", input: "∃ x : A, Q x", output: "Q a" },
  { from: "exists_quantification", to: "any", scope: "context", title: "Unpack an existential fact", reference: "Take",
    detail: "Name a witness and a proof of its property.", input: "∃ x : A, P x", output: "a : A, ha : P a" },
  { from: "implication", to: "any", scope: "goal", title: "Assume the premise", reference: "Introduce",
    detail: "Introduce a local proof of the premise and prove the conclusion from it.", input: "P → Q", output: "h : P ⊢ Q" },
  { from: "implication", to: "any", scope: "context", title: "Use an implication", reference: "Apply",
    detail: "When its conclusion is your target, applying it leaves the premise to prove. Supply a known proof with Use to close the goal directly.",
    input: "P → Q", output: "P ⊢ Q" },
  { from: "conjunction", to: "any", scope: "goal", title: "Prove both parts", reference: "Split",
    detail: "Split opens the left and right goals.", input: "P ∧ Q", output: "P | Q" },
  { from: "conjunction", to: "any", scope: "context", title: "Extract both facts", reference: "Take",
    detail: "Take the conjunction apart to make both facts available.", input: "P ∧ Q", output: "hp : P, hq : Q" },
  { from: "disjunction", to: "any", scope: "goal", title: "Choose an alternative", reference: "Left",
    detail: "Left proves the first proposition. Right proves the second.", input: "P ∨ Q", output: "P | Q" },
  { from: "disjunction", to: "any", scope: "context", title: "Reason in both cases", reference: "Cases on",
    detail: "Open one proof for each possible alternative.", input: "h : P ∨ Q", output: "hp : P ⊢ G | hq : Q ⊢ G" },
  { from: "equivalence", to: "implication", scope: "goal", title: "Prove both directions", reference: "Split",
    detail: "Split opens forward and backward implications.", input: "P ↔ Q", output: "P → Q | Q → P" },
  { from: "negation", to: "atomized", scope: "goal", title: "Assume the negated proposition", reference: "Introduce",
    detail: "Introduce a proof of the proposition and derive False.", input: "¬ P", output: "h : P ⊢ False" },
  { from: "equality", to: "any", scope: "context", title: "Rewrite by equality", reference: "Rewrite",
    detail: "Replace an occurrence of one side with the other in the target or a local fact.", input: "s = t", output: "C(t)" },
  { from: "equality", to: "closed", scope: "goal", title: "Close by definitional equality", reference: "reflexivity",
    detail: "Lean reduces both sides and closes the goal when they are definitionally equal.", input: "s = t", output: "∅" },
]

export function parseSemanticQuery(text: string, goal: ObjectName | undefined) {
  const query = text.trim().toLowerCase()
  const pieces = query.match(/^(.*?)(?:\s+in\s+(goal|context|book|steps))?$/u)
  const body = pieces?.[1] ?? ""
  const scope = pieces?.[2] as Scope | undefined
  const parts = body.split(/\s+relates\s+to(?:\s+|$)|\s*=>\s*/u)
  const current = !body || parts[0] === "goal"
  const from = current ? goal ?? "any" : objectName(parts[0])
  const to = parts.length > 1 ? objectName(parts[1]) : "any"
  const name = !from && parts.length === 1 ? body.replace(/^\[|\]$/g, "") : undefined
  const error = !from && !name ? "Choose an input object, such as forall_quantification or goal."
    : !to || parts.length > 2 ? "Choose one result object after relates to. Use any for an unspecified result."
      : undefined
  return { from, to, scope, current, error, name }
}

function normalized(text: string) {
  return text.replace(/\s+/gu, "")
}

function substitute(body: string, variable: string, value: string) {
  return body.replace(/[\p{L}_][\p{L}\p{N}_']*/gu, (token) => token === variable ? value : token)
}

function localTransitions(binding: Binder, context: Binder[], target: string): Transition[] {
  const from = objectOf(binding.type)
  if (!from) return []
  const base = { from, scope: "context" as const, title: `[${binding.id}]`, input: binding.type }
  const quantifier = quantified(binding.type)
  if (quantifier) {
    if (from === "exists_quantification") return [{
      ...base, to: objectOf(quantifier.body) ?? "any", output: quantifier.body, reference: "Take",
      detail: "Take this fact apart to obtain a fresh witness and a proof of the displayed predicate at that witness.",
    }]
    const domain = quantifier.type
    const witnesses = domain && !/[∀∃]|\bfun\b/u.test(quantifier.body)
      ? context.filter((binder) => normalized(binder.type) === normalized(domain)) : []
    const choices = witnesses.map((witness) => {
      const output = substitute(quantifier.body, quantifier.variable, witness.id)
      const argument = `(${witness.id})`
      const implication = objectOf(output) === "implication" && splitObject(output, "→")
      const premise = implication && context.find((fact) => normalized(fact.type) === normalized(implication[0]))
      const fit = normalized(output) === normalized(target)
      const conclusion = implication ? implication[1] : ""
      const canApply = implication && normalized(conclusion) === normalized(target)
      return { output, fit, canApply, premise, conclusion, argument }
    })
    const choice = choices.find((candidate) => candidate.fit || candidate.canApply && candidate.premise)
      ?? choices.find((candidate) => candidate.canApply) ?? choices[0]
    const output = choice?.output ?? quantifier.body
    const specialization: Transition = { ...base, to: objectOf(output) ?? "any", output,
      reference: choice?.canApply ? "Apply" : "Use",
      code: choice?.fit ? `Use [${binding.id}] with ${choice.argument}.` : undefined,
      detail: choice ? "Specializing this fact at a value in context gives the displayed type."
        : "Supply a value of the quantified type to obtain this body at that value." }
    const conditional = objectOf(output) === "implication" && splitObject(output, "→")
    if (!conditional) return [specialization]
    const conclusion = conditional[1]
    const consequent: Transition = { ...base, to: objectOf(conclusion) ?? "any", output: conclusion,
      reference: choice?.premise ? "Use" : "Apply",
      detail: choice?.premise ? `Specialize first, then supply [${choice.premise.id}] to discharge the resulting premise.`
        : "Supply a value of the quantified type, then prove the resulting premise to obtain this conclusion.",
      code: choice?.canApply ? choice.premise ? `Use [${binding.id}] with ${choice.argument}, (${choice.premise.id}).`
        : `Apply [${binding.id}] with ${choice.argument}.` : undefined }
    return [consequent, specialization]
  }
  if (from === "implication" || from === "conjunction") {
    const parts = splitObject(binding.type, from === "implication" ? "→" : "∧")
    if (parts) return {
      implication: [parts[1]], conjunction: parts,
    }[from].map((output) => ({ ...base, to: objectOf(output) ?? "any", output,
      reference: from === "implication" ? "Apply" : "Take",
      detail: from === "implication" ? "Prove or supply this fact’s premise to get its conclusion." : "Take this conjunction apart to use this component.",
      code: from === "implication" && normalized(output) === normalized(target) ? `Apply [${binding.id}].` : undefined }))
  }
  return [{ ...base, to: from, output: binding.type, reference: "Use", detail: "A fact in the current local context.",
    code: normalized(binding.type) === normalized(target) ? `Use [${binding.id}].` : undefined }]
}

export function searchProofObjects(query: string, goal: string, shape: string | undefined, context: Binder[], book: SearchSymbol[]) {
  const goalKind = objectOf(goal, shape)
  const parsed = parseSemanticQuery(query, goalKind)
  if (parsed.error || !goal && !query.trim()) return { ...parsed, hits: [] }
  const goalCandidates = parsed.current && parsed.from === "any" && !goal ? [] : steps
  const actual = context.flatMap((fact) => localTransitions(fact, context, goal))
  const declarations: Transition[] = book.flatMap((item) => {
    const result = objectOf(item.type)
    if (!result) return []
    const base = { scope: "book" as const, title: `[${item.id}]`, output: item.type,
      detail: "A declaration available in the active book or its prerequisites." }
    const inputMatches = item.premises.flatMap((premise) => {
      const input = objectOf(premise.type)
      return input ? [{ ...base, input: premise.type, from: input, to: result }] : []
    })
    const resultMatches = localTransitions({ id: item.id, type: item.type }, [], "").map((match) =>
      ({ ...base, input: match.input, from: match.from, to: match.to, output: match.output,
        detail: match.to === match.from ? base.detail : match.detail }))
    return [...inputMatches, ...resultMatches]
  })
  const name = parsed.name
  const matches = (row: Transition) => name
    ? [row.title, row.reference, row.input, row.output].some((field) => field?.toLowerCase().includes(name))
    : (parsed.from === "any" || parsed.from === row.from
    || parsed.current && !!row.code && parsed.to === "any")
    && (parsed.to === "any" || row.to === "any" || parsed.to === row.to)
  const concrete = parsed.scope === "steps" ? [] : [...actual, ...declarations]
    .filter((row) => (!parsed.scope || row.scope === parsed.scope) && matches(row))
    .sort((a, b) => Number(Boolean(b.code)) - Number(Boolean(a.code)))
  const rules = parsed.scope === "book" ? [] : goalCandidates
    .filter((row) => (!parsed.scope || parsed.scope === "steps" || parsed.scope === row.scope) && matches(row))
  return { ...parsed, hits: [...concrete, ...rules].slice(0, 40) }
}
