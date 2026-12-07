import type { Binder, Deck, Entry, Subgoal } from "./deck"
import { bracketReference, type ReferenceDoc } from "./proofReference"

export function bindingReference(deckKey: string, entry: Entry, binder: Binder, subgoals: Subgoal[]): ReferenceDoc {
  const kind = entry.variables?.some((variable) => variable.id === binder.id) ? "Variable"
    : subgoals.some((goal) => !goal.case && goal.label === binder.id) ? "Subgoal"
      : entry.hypotheses?.some((hypothesis) => hypothesis.id === binder.id) ? "Hypothesis" : "Local fact"
  const variable = kind === "Variable"
  return {
    id: "local/" + deckKey + "/" + entry.id + "/" + binder.id + "/" + encodeURIComponent(binder.type),
    title: binder.id, kind, syntax: binder.id + " : " + binder.type,
    summary: variable ? "This variable is available in the current proof context."
      : kind === "Subgoal" ? "This fact can be cited after the named subgoal has been proved."
        : "This fact is available in the local proof context at the inspected step.",
    formula: { text: binder.type },
    examples: variable
      ? [{ code: "To show [S1]: " + binder.id + " = " + binder.id + "\n  By reflexivity.", label: "Use the variable by name in a mathematical expression." }]
      : [{ code: "Use [" + binder.id + "].", label: "Use the named fact when its statement matches your goal." }],
  }
}

export function entryReference(deck: Deck, item: Entry, active: Entry, verified: readonly string[]): ReferenceDoc {
  const definition = item.kind === "definition"
  const isEarlier = deck.entries.indexOf(item) < deck.entries.indexOf(active)
  const availability = item.id === active.id ? "Current entry"
    : !isEarlier ? "Later in deck"
      : definition ? "In scope"
        : verified.includes(item.id) ? "Earlier · verified" : item.worked ? "Earlier · worked example" : "Earlier · proof needed"
  const bindings = [...item.variables ?? [], ...item.hypotheses ?? []]
  const fields = bindings.length ? ["Proof context", ...bindings.map((binder) => binder.id + " : " + binder.type)].join("\n") : undefined
  const example = definition
    ? { code: "Unfold [" + item.id + "].", label: "Expand this definition in a later goal that uses prooflab_" + item.id + "." }
    : item.worked && item.proof
      ? { code: item.proof.trimEnd(), label: "Worked proof from this deck." }
      : { code: "Apply [" + item.id + "].", label: "After checking this theorem, apply it in a later proof when its conclusion fits." }
  return {
    id: "deck/" + deck.key + "/" + item.id,
    title: item.title, kind: definition ? "Definition" : item.kind === "theorem" ? "Theorem" : "Proposition",
    summary: item.description ?? (definition ? "A named definition from the current deck." : "A proposition from the current deck."),
    formula: { text: item.statement, latex: item.latex },
    syntax: definition ? "prooflab_" + item.id + " " + (item.signature ?? "") + " := " + (item.value ?? "") : "[" + item.id + "]",
    notes: [availability + (isEarlier && !definition ? ". Lean checks the earlier proof when it is cited." : "."), ...(fields ? [fields] : [])],
    examples: [example], entryId: item.id, deckKey: deck.key,
  }
}

export function unknownReference(id: string): ReferenceDoc {
  return {
    ...bracketReference,
    id: "unresolved/" + id, title: "[" + id + "]", kind: "Unresolved reference",
    summary: "ProofLab could not find this name at the inspected step. Check its spelling and where it was declared.",
  }
}
