import type { Binder, Deck, Entry, Subgoal } from "./deck"
import { bracketReference, type ReferenceDoc } from "./proofReference"

function signatureParts(signature: string) {
  const parameters: NonNullable<ReferenceDoc["parameters"]>[number][] = []
  const brackets: Record<string, string> = { "(": ")", "{": "}", "[": "]", "⦃": "⦄" }
  let rest = signature.trim()
  while (Object.hasOwn(brackets, rest[0])) {
    const opener = rest[0]
    const stack = [brackets[opener]]
    let end = 1
    for (; end < rest.length && stack.length; end++) {
      const char = rest[end]
      if (char === stack.at(-1)) stack.pop()
      else if (Object.hasOwn(brackets, char)) stack.push(brackets[char])
    }
    if (stack.length) break
    const contents = rest.slice(1, end - 1)
    const colon = contents.indexOf(":")
    if (colon < 0 && opener !== "[") break
    const names = colon < 0 ? ["(instance)"] : contents.slice(0, colon).trim().split(/\s+/)
    const type = contents.slice(colon + 1).trim()
    const role = opener === "(" ? "Explicit argument" : opener === "[" ? "Instance argument" : "Implicit argument"
    parameters.push(...names.map((name) => ({ name, type, role })))
    rest = rest.slice(end).trimStart()
  }
  return { parameters, result: rest.startsWith(":") ? rest.slice(1).trim() : "" }
}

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
        : item.library ? "Earlier · library rule"
        : verified.includes(item.id) ? "Earlier · verified" : item.worked ? "Earlier · worked example" : "Earlier · proof needed"
  const leanName = "prooflab_" + item.id
  const signature = definition ? signatureParts(item.signature ?? "") : undefined
  const parameters = (signature?.parameters ?? [
    ...item.variables?.map((binder) => ({ name: binder.id, type: binder.type, role: "Explicit argument" })) ?? [],
    ...item.hypotheses?.map((binder) => ({ name: binder.id, type: binder.type, role: "Premise" })) ?? [],
  ]).map((parameter) => ({ ...parameter,
    description: item.parameter_docs && Object.hasOwn(item.parameter_docs, parameter.name)
      ? item.parameter_docs[parameter.name] : undefined,
  }))
  const example = item.usage ? { code: item.usage, label: item.usage_note ?? "Example use in a later proof." }
    : definition
    ? { code: "Unfold [" + item.id + "].", label: "Expand this definition in a later goal that uses prooflab_" + item.id + "." }
    : item.worked && item.proof
      ? { code: item.proof.trimEnd(), label: "Worked proof from this deck." }
      : { code: "Apply [" + item.id + "].", label: "After checking this theorem, apply it in a later proof when its conclusion fits." }
  return {
    id: "deck/" + deck.key + "/" + item.id,
    title: item.title, kind: definition ? "Definition" : item.kind === "theorem" ? "Theorem" : "Proposition",
    summary: item.description ?? (definition ? "A named definition from the current deck." : "A proposition from the current deck."),
    formula: { text: item.statement, latex: item.latex },
    syntax: "[" + item.id + "]",
    signature: definition ? leanName + " " + (item.signature ?? "")
      : leanName + parameters.map((parameter) => " (" + parameter.name + " : " + parameter.type + ")").join("")
        + " : " + item.goal,
    parameters,
    definition: definition ? item.value : undefined,
    result: definition ? { label: "Result type", type: signature?.result ?? "" }
      : { label: "Conclusion", type: item.goal ?? item.statement },
    notes: [availability + (isEarlier && !definition ? ". Lean checks the earlier proof when it is cited." : ".")],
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
