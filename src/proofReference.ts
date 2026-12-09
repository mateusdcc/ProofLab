import { stepDetails } from "./proofRuleDetails"
import ruleSpecs from "../kernel/src/rules.json"
import type { LeanDeclaration } from "./deck"

export type Example = { code: string; label: string }

export type ReferenceDoc = {
  id: string
  title: string
  kind: string
  summary: string
  syntax?: string
  examples: readonly Example[]
  notes?: readonly string[]
  entryId?: string
  deckKey?: string
  formula?: { text: string; latex?: string }
  signature?: string
  parameters?: readonly { name: string; type: string; role: string; description?: string }[]
  result?: { label: string; type: string }
  definition?: string
  transitions?: readonly string[]
}

type TopicGroup = "Steps" | "Clauses" | "Methods" | "Notation" | "Types"
type Topic = ReferenceDoc & { group: TopicGroup; tokens: readonly string[] }

const topicKinds: Record<TopicGroup, string> = {
  Steps: "Proof step", Clauses: "Clause", Methods: "Method", Notation: "Notation", Types: "Type or proposition",
}

function topic(group: TopicGroup, title: string, summary: string, syntax: string, example: string, label: string, tokens = [title], notes?: string[]): Topic {
  const rule = Object.hasOwn(ruleSpecs, title) ? ruleSpecs[title as keyof typeof ruleSpecs] : undefined
  const detail = Object.hasOwn(stepDetails, title) ? stepDetails[title] : undefined
  const examples = [{ code: example, label }]
  const extra = rule?.example ?? detail?.example
  if (extra) examples.push(extra)
  return { id: "reference/" + encodeURIComponent(title), title, group, kind: topicKinds[group], summary, syntax, tokens,
    examples, transitions: rule?.patterns ?? detail?.patterns, notes }

}

export const referenceTopics = [
  topic("Steps", "From", "Cite a hypothesis, completed subgoal, or earlier declaration as the basis for a step.", "From [reference], …", "From [H1], we have 2x + 3 = 4.\nFrom [H1], algebraically.", "First restate the hypothesis. Then use it to close an algebraic goal."),
  topic("Steps", "To show", "Open a named subgoal. Indent its proof by two spaces, then dedent to return to the outer goal.", "To show [name]: proposition", "To show [S1]: 2x = 1.\n  From [H1], algebraically.\nFrom [S1], algebraically.", "Prove the intermediate equality before using it.", ["To show"], ["The name is available to later steps after its body ends."]),
  topic("Steps", "Therefore", "State the exact conclusion of the current goal and give a justification.", "Therefore, method, conclusion.", "Therefore, algebraically, x = 1 / 2.", "If the current goal is x = 1/2, Lean checks both the stated conclusion and the arithmetic."),
  topic("Steps", "By", "Give a method or a short natural-language justification for the current goal.", "By method.", "By reflexivity.\n\nBy integer arithmetic.", "Two alternative steps for different goals.", ["By"], ["Built-in methods run locally in Lean. For an open-ended justification, select Check proof to enable the local translator if configured."]),
  topic("Steps", "Use", "Close the current goal with a named fact of the required type.", "Use [reference] [with (argument), …].", "Use [H1].", "If H1 has type P and the goal is P, this finishes it. Arguments can specialize a universal fact."),
  topic("Steps", "Use Lean", "Close a goal with a public theorem from the selected Lean runtime. Lean infers implicit parameters and checks the conclusion and its axioms.", "Use Lean qualifiedName [with (argument), …].", "Use Lean abs_le.mpr with (⟨lower, upper⟩).", "For an absolute-value bound, `.mpr` takes a conjunction of the lower and upper bounds. The autocomplete menu shows the directions of an equivalence and offers a complete line when Lean can fill the arguments from your goal and local facts."),
  topic("Steps", "Exact", "Close the goal with the exact fact you cite. This is an alias for Use.", "Exact [reference].", "Exact [S1].", "Use a completed subgoal whose statement matches the current goal."),
  topic("Steps", "Apply", "Use a fact or theorem whose conclusion matches the current goal. Its premises become new goals.", "Apply [reference] [with (argument), …] [using [fact], …].", "Apply [H1] using [H2].", "With H1 : P → Q and H2 : P, prove Q by applying the implication. The optional using clause fills matching premises from facts you name. Other premises stay open."),
  topic("Steps", "Rewrite", "Replace an occurrence of one side of an equality with the other.", "Rewrite [equality] [backwards] [with (argument), …] [in [fact]].", "Rewrite [H1] backwards.\nRewrite [plus_succ_right] with (a), (k) in [H2].", "Reverse one equality, then specialize a recursive addition rule and rewrite the local fact H2.", ["Rewrite"], ["Without a location the rewrite acts on the goal. Parenthesize each explicit argument to the rule."]),
  topic("Steps", "Chain", "Join two equalities whose middle expression matches to close an equality goal.", "Chain [first] with [second].", "Chain [hAB] with [hBC].", "With a = b and b = c, close the goal a = c."),
  topic("Steps", "Change goal to", "Restate the current goal using an expression Lean can reduce to the same proposition.", "Change goal to expression.", "Change goal to Nat.succ (n + 0) = Nat.succ n.\nBy reflexivity.", "For the goal (n + 0) + 1 = n + 1, expose the successors."),
  topic("Steps", "Induct on", "Prove a claim at zero and then prove it at a successor using its value at the predecessor.", "Induct on variable.", "Induct on n.\nCase zero:\n  By reflexivity.\nCase successor as k, [IH]:\n  Rewrite [plus_succ_right].\n  Rewrite [IH].", "Prove 0 ⊕ n = n from the Natural Numbers deck. The predecessor k and fact IH belong to the successor case.", ["Induct on"]),
  topic("Steps", "Cases on", "Prove the goal separately for the left and right alternatives in a local disjunction.", "Cases on [fact].", "Cases on [h].\nCase left as [hp]:\n  Right.\n  Use [hp].\nCase right as [hq]:\n  Left.\n  Use [hq].", "Turn h : P ∨ Q into Q ∨ P, using one scoped assumption in each alternative."),
  topic("Steps", "Case", "Focus one branch of a case split, conjunction, equivalence, or induction. Indent its body by two spaces.", "Case zero:\nCase successor as predecessor, [hypothesis]:\nCase left as [fact]:\nCase right as [fact]:\nCase left: / Case right:\nCase forward: / Case backward:", "Split.\nCase left:\n  Use [H1].\nCase right:\n  Use [H2].", "Name the two goals from splitting P ∧ Q.", ["Case", "Case zero", "Case successor as", "Case left", "Case right", "Case forward", "Case backward"]),
  topic("Steps", "Unfold", "Expand a definition so you can work with its body.", "Unfold [definition] [in [fact]].", "Unfold [even].\nWitness 0.\nBy reflexivity.", "Prove that zero is even using the Foundations definition. Add in [fact] to expand a definition inside a local hypothesis."),
  topic("Steps", "Introduce", "Name an assumption from an implication or a variable from a universal statement.", "Introduce name.", "Introduce h.\nUse [h].", "Prove P → P by assuming P under the name h."),
  topic("Steps", "Define", "Give a mathematical object a local name. Its value can use anything already in scope.", "Define [name] [: type] := expression.", "Define [F] : Set (Set X) := {U | U ∈ T ∧ U ⊆ A}.\nDefine [g] : X → Z := λ x ↦ h (f x).", "Name a family of sets or an anonymous function. In later expressions write F or g. Their names belong to the current proof scope."),
  topic("Steps", "Extensionally", "Prove equality of sets by checking membership at an arbitrary point.", "Extensionally as point.", "Extensionally as x.\nSplit.", "For A = B, introduce x and ask for x ∈ A ↔ x ∈ B. Split separates the two inclusions. This step uses the set library."),
  topic("Steps", "Witness", "Supply a value for an existential goal. The new goal is to prove the required property for that value.", "Witness expression.", "Witness (n + 1).\nBy reflexivity.", "For ∃ k : Nat, k = n + 1, choose n + 1 and prove the resulting equality.", ["Witness"], ["The witness must have the type named in the existential statement."]),
  topic("Steps", "Split", "Turn a conjunction or an equivalence into separate goals.", "Split.", "Split.\nUse [H1].\nUse [H2].", "For P ∧ Q, prove P first and Q second."),
  topic("Steps", "Take", "Unpack a conjunction or an existential hypothesis and name its two parts.", "Take [reference] apart as first, second.", "Take [H1] apart as hP, hQ.\nUse [hQ].", "From H1 : P ∧ Q, recover the proof of Q.", ["Take"], ["For an existential hypothesis, the first name is the witness and the second is the proof of its property."]),
  topic("Steps", "Left", "Choose the first alternative of a disjunction.", "Left.", "Left.\nUse [H1].", "For P ∨ Q, reduce the goal to P."),
  topic("Steps", "Right", "Choose the second alternative of a disjunction.", "Right.", "Right.\nUse [H2].", "For P ∨ Q, reduce the goal to Q."),
  topic("Clauses", "we have", "Restate a single cited fact as a mathematical expression. Lean checks that the expression has the type of that fact.", "From [reference], we have expression.", "From [H1], we have that x = 2.", "Confirm what H1 says before reasoning from it.", ["we have", "we have that"]),
  topic("Clauses", "apart as", "Separate the name of the fact used by Take from the two names introduced by the step.", "Take [reference] apart as first, second.", "Take [H1] apart as k, hK.", "For H1 : ∃ k : Int, n = 2 * k, name the witness k and the equality hK."),
  topic("Clauses", "with", "Supply the explicit arguments of a theorem or name the second equality in a Chain step.", "Use Lean name with (argument), ….", "Use Lean Classical.em with (P).", "The declaration takes P : Prop and proves P ∨ ¬P."),
  topic("Clauses", "using", "Supply facts to the premises opened by Apply.", "Apply [rule] using [fact], ….", "Apply [topology_open_intersection] using [top], [openA], [openB].", "With a topology and two open sets, cite the three facts to prove openness of their intersection."),
  topic("Clauses", "backwards", "Reverse the orientation of a rewrite rule.", "Rewrite [equality] backwards.", "Rewrite [h] backwards.", "With h : a = b, replace occurrences of b by a."),
  topic("Clauses", "in", "Rewrite a local fact while keeping the target selected.", "Rewrite [equality] in [fact].", "Rewrite [hEq] in [hP].", "With hEq : a = b and hP : P a, obtain hP : P b."),
  topic("Clauses", "as", "Choose names for the bindings introduced by a case.", "Case left as [h]:", "Cases on [hOr].\nCase left as [hp]:\n  Use [hp].", "A left disjunct becomes the new local fact hp."),
  topic("Methods", "algebraically", "Run Lean’s grind tactic. It combines equality reasoning, theorem instantiation, and specialized solvers, including arithmetic.", "By arithmetic.  /  From [reference], algebraically.", "By arithmetic.\n\nFrom [H1], algebraically.", "Prove 2 * (n + 3) = 2 * n + 6 over Nat, or use H1 : 2 * x = 4 to prove x = 2.", ["algebraically", "arithmetically", "arithmetic", "algebra"], [
    "Read the types and hypotheses in Goals before choosing a method. Custom recursive operations may need an explicit rewrite or induction.",
    "The cited form attempts to clear uncited local facts where Lean permits it. The Step trace shows the tactic and goal transition.",
  ]),
  topic("Methods", "integer arithmetic", "Run Lean’s omega solver for linear constraints over natural numbers and integers.", "By integer arithmetic.", "By integer arithmetic.", "For m ≤ n over natural numbers, prove m < n + 1.", ["integer arithmetic"], ["Constant multiples such as 2 * n are linear. Products of two variable quantities fall outside ordinary linear arithmetic."]),
  topic("Methods", "linear arithmetic", "Run Mathlib’s linarith tactic on linear equalities and inequalities.", "By linear arithmetic.", "By linear arithmetic.", "Given 0 < x and x < y over the reals, prove 0 < y."),
  topic("Methods", "nonlinear arithmetic", "Run Mathlib’s nlinarith tactic with additional polynomial facts.", "By nonlinear arithmetic.", "By nonlinear arithmetic.", "Prove 0 ≤ x ^ 2 over the reals."),
  topic("Methods", "polynomial identity", "Normalize both sides of a polynomial equality using Mathlib’s ring tactic.", "By polynomial identity.", "By polynomial identity.", "Prove (x + y) ^ 2 = x ^ 2 + 2 * x * y + y ^ 2 over the reals."),
  topic("Methods", "numeric normalization", "Evaluate and compare exact numeric expressions using Mathlib’s norm_num tactic.", "By numeric normalization.", "By numeric normalization.", "Prove 1 / 2 + 1 / 3 = (5 : ℝ) / 6."),
  topic("Methods", "positivity", "Use Mathlib’s positivity tactic to prove expressions are positive or nonnegative.", "By positivity.", "By positivity.", "Prove 0 < x ^ 2 + 1 over the reals."),
  topic("Methods", "contradiction", "Find an inconsistency among local assumptions and close the current goal.", "By contradiction.", "By contradiction.", "With p : P and hn : ¬ P, derive any conclusion."),
  topic("Methods", "reflexivity", "Close an equality whose two sides are identical after Lean reduces their definitions.", "By reflexivity.", "By reflexivity.", "For the goal x = x, no hypothesis is needed.", ["reflexivity", "reflexively"]),
  topic("Methods", "assumption", "Close the goal using a matching fact from the local proof context.", "By assumption.", "By assumption.", "If some hypothesis already proves P, this closes a goal of P."),
  topic("Methods", "symmetry", "Reverse the two sides of the current equality goal.", "By symmetry.", "By symmetry.\nUse [H1].", "For goal a = b and H1 : b = a, reverse the goal before using H1."),
  topic("Methods", "simplification", "Simplify the goal and hypotheses using Lean’s rewrite rules. The step may close the goal or leave a simpler one.", "By simplification.", "By simplification.", "For n : Nat, simplify n + 0 = n."),
  topic("Methods", "square nonnegativity", "Close a goal stating that an integer square is nonnegative.", "By square nonnegativity.", "By square nonnegativity.", "Prove 0 ≤ n ^ 2 for n : Int."),
  topic("Methods", "decide", "Use a decision procedure to check a closed, computable proposition.", "By decide.", "By decide.", "Lean can compute the truth of 2 + 3 = (5 : Nat)."),
  topic("Methods", "truth", "Prove the proposition True, including a goal that reduces to True.", "By truth.", "By truth.", "Membership in the whole set reduces to the always-true condition."),
  topic("Methods", "excluded middle", "Use classical logic to prove that a proposition holds or its negation holds.", "By excluded middle.", "To show [either]: x ∈ A ∨ x ∉ A.\n  By excluded middle.", "Use Cases on [either] to handle the two alternatives separately."),
  topic("Notation", "[reference]", "Square brackets cite a declaration from the proof or the current deck by identifier.", "[identifier]", "From [H1], algebraically.\nApply [natural_add_zero].", "A local hypothesis and a prior deck theorem can both be cited by name.", ["[", "]"], ["The scope of a local declaration and the order of deck entries determine where it can be cited."]),
  topic("Notation", "=", "Equality compares two expressions of the same type.", "left = right", "Therefore, reflexivity, x = x.", "Conclude an equality using reflexivity.", ["="]),
  topic("Notation", "≠", "Inequality states that two expressions are different.", "left ≠ right", "To show [S1]: a ≠ b", "Open a subgoal that asks for a proof of inequality.", ["≠", "!="]),
  topic("Notation", "< ≤ > ≥", "Ordering compares values of an ordered type. The non-strict operators allow equality.", "a < b, a ≤ b, a > b, a ≥ b", "To show [S1]: n < n + 1\n  By integer arithmetic.", "Prove a strict bound for n : Nat.", ["<", "≤", ">", "≥", "<=", ">="]),
  topic("Notation", "+ −", "Addition combines two values. Minus can subtract a value or negate one.", "a + b, a - b, -a", "To show [S1]: t + 3 = 4", "Use arithmetic notation in a subgoal.", ["+", "-", "−"]),
  topic("Notation", "× ÷ ^", "Use * for scalar multiplication, / for division, and ^ for powers. Lean interprets division from the types of its operands.", "a * b, a / b, a ^ n", "Witness (n ^ 2).\n\nFrom [H1], therefore, algebraically, x = 1 / 2.", "A square witness and a rational conclusion.", ["*", "/", "^", "×", "÷"], ["A coefficient such as 2x can stand for 2 * x. Use explicit * when writing a product of two variables."]),
  topic("Notation", "%", "For natural numbers, % computes the remainder after whole-number division.", "a % b", "To show [remainder]: (13 : Nat) % 4 = 1\n  By decide.", "Thirteen has remainder one when divided by four."),
  topic("Notation", "→", "An implication A → B says that a proof of A gives a proof of B. In a type it can also denote a function.", "A → B or A -> B", "Introduce h.\nUse [h].", "For P → P, assume P and use it.", ["→", "->", "⇒", "⟹"], ["Use → or -> in a formal goal. The heavier arrows commonly appear in displayed deck statements."]),
  topic("Notation", "∧", "A conjunction holds when both propositions hold.", "P ∧ Q", "Split.\nUse [H1].\nUse [H2].", "Prove each side of P ∧ Q.", ["∧"]),
  topic("Notation", "∨", "A disjunction holds when at least one proposition holds.", "P ∨ Q", "Right.\nUse [H1].", "For P ∨ Q with H1 : Q, choose the right side.", ["∨"]),
  topic("Notation", "¬", "Negation says that assuming a proposition leads to False.", "¬ P", "Introduce h.\nApply [H1].\nUse [h].", "To prove ¬ P from H1 : P → False, assume P and derive False.", ["¬"]),
  topic("Notation", "↔", "An equivalence says that each proposition implies the other.", "P ↔ Q", "Split.\nIntroduce h.", "Split the two implications, then introduce the first assumption.", ["↔"]),
  topic("Notation", "∃", "An existential statement asserts that some value has a given property.", "∃ name : Type, property", "Witness 0.\nBy reflexivity.", "For ∃ k : Int, k = 0, choose zero.", ["∃"]),
  topic("Notation", "∀", "A universal statement asserts a property for every value of the indicated type.", "∀ name : Type, property", "Introduce n.\nBy reflexivity.", "Prove ∀ n : Nat, n = n by taking an arbitrary n.", ["∀"]),
  topic("Notation", "∈ ∉", "Membership says that an element belongs to a collection. Nonmembership says it does not.", "a ∈ S or a ∉ S", "To show [S1]: a ∈ S", "Open a membership goal using the collection type in your deck.", ["∈", "∉"]),
  topic("Notation", "∪ ∩ ∅", "Union and intersection combine collections. The empty collection contains no elements.", "A ∪ B, A ∩ B, ∅", "To show [S1]: x ∈ A ∩ B", "Ask for membership in an intersection when the deck supplies the required types.", ["∪", "∩", "∅"]),
  topic("Notation", "⊆ ⊂", "A subset is contained in another collection. A proper subset also excludes equality.", "A ⊆ B or A ⊂ B", "To show [S1]: A ⊆ B", "Start a subset proof for compatible collections.", ["⊆", "⊂"]),
  topic("Notation", "∣", "Divisibility says that the right-hand value is a multiple of the left-hand one.", "a ∣ b", "To show [S1]: (3 : Int) ∣ 6", "State an integer divisibility goal.", ["∣"]),
  topic("Notation", "∘", "Function composition applies the right-hand function first, then the left-hand function.", "f ∘ g", "To show [S1]: (f ∘ g) x = f (g x)\n  By reflexivity.", "Unfold composition for compatible functions.", ["∘"]),
  topic("Notation", "↦", "This arrow separates a function parameter from its body in Lean function notation.", "fun x ↦ expression", "To show [S1]: (fun x : Nat ↦ x) 0 = 0\n  By reflexivity.", "Apply the identity function to zero.", ["↦", "=>"]),
  topic("Notation", "Grouping", "Parentheses group an expression and can make the order of operations explicit.", "(expression)", "Witness (n + 1).", "Keep the arithmetic expression together as the witness.", ["(", ")"]),
  topic("Notation", "Separators", "A colon introduces a subgoal statement or a type. Commas separate clauses or names. A period ends a proof step.", "To show [name]: proposition", "Take [H1] apart as hP, hQ.\nTherefore, reflexivity, x = x.", "Separate two names or mark the boundaries of a justification.", [":", ",", "."]),
  topic("Notation", "--", "A line beginning with -- is a comment. It has no effect on the proof.", "-- comment", "-- Isolate the variable before dividing.", "Leave a note beside a difficult step."),
  topic("Notation", "Numerals", "Numeric literals such as 0 and 1 take their type from the surrounding expression. Add a type when it would otherwise be ambiguous.", "(number : Type)", "To show [S1]: (1 : Rat) / 2 = 1 / 2\n  By reflexivity.", "Use a type annotation to keep division rational.", []),
  topic("Types", "Nat", "Natural numbers are 0, 1, 2, and so on.", "n : Nat", "To show [S1]: (0 : Nat) ≤ 3\n  By decide.", "Check a closed natural-number inequality.", ["Nat", "ℕ"]),
  topic("Notation", "Nat.succ", "The successor of a natural number n is the next natural number, n + 1.", "Nat.succ n", "To show [next]: Nat.succ n = n + 1\n  By reflexivity.", "Lean can compute n + 1 to the successor of n."),
  topic("Types", "Int", "Integers include negative numbers, zero, and positive numbers.", "z : Int", "To show [S1]: (-2 : Int) + 2 = 0\n  By decide.", "Check an integer equality.", ["Int", "ℤ"]),
  topic("Types", "Rat", "Rational numbers can represent exact fractions.", "x : Rat", "To show [S1]: (1 : Rat) / 2 + 1 / 2 = 1\n  By arithmetic.", "Prove an equality between fractions.", ["Rat", "ℚ"]),
  topic("Types", "Prop", "Prop is the type of statements that can be proved.", "P : Prop", "Introduce h.\nUse [h].", "Given P : Prop, prove P → P."),
  topic("Types", "True / False", "True has a proof without assumptions. False has no proof without a contradiction.", "True or False", "By decide.", "Close the goal True.", ["True", "False", "⊤", "⊥"]),
] as const

export const referenceGroups = ["Steps", "Clauses", "Methods", "Notation", "Types"] as const

const byToken = new Map(referenceTopics.flatMap((doc) => doc.tokens.map((token) => [token.toLowerCase(), doc] as const)))
const escapePattern = (text: string) => text.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&")
const names = (groups: TopicGroup[]) => referenceTopics.filter((doc) => groups.includes(doc.group))
  .flatMap((doc) => doc.tokens).sort((a, b) => b.length - a.length).map(escapePattern).join("|")
export const keywordPattern = new RegExp("^(?:" + names(["Steps", "Clauses"]) + ")\\b", "i")
export const methodPattern = new RegExp("^(?:" + names(["Methods"]) + ")\\b", "i")
export const keywordOptions = referenceTopics.filter((doc) => doc.group === "Steps")
export const methodOptions = referenceTopics.filter((doc) => doc.group === "Methods")
export const bracketReference = referenceTopics.find((doc) => doc.title === "[reference]")!

const expressionToken = new RegExp(
  "\\[[A-Za-z][A-Za-z0-9_]*\\]|\\b(?:" + names(["Steps", "Clauses", "Methods"]) + ")\\b|"
  + "[\\p{L}_][\\p{L}\\p{N}_']*(?:\\.[\\p{L}_][\\p{L}\\p{N}_']*)*|\\d+(?:/\\d+)?|½|"
  + referenceTopics.filter((doc) => doc.group === "Notation").flatMap((doc) => doc.tokens)
      .sort((a, b) => b.length - a.length).map(escapePattern).join("|"),
  "giu",
)

export function referenceTokenAt(line: string, offset: number, side: -1 | 1) {
  if (line.trimStart().startsWith("--")) {
    const start = line.indexOf("--")
    return offset >= start && offset < start + 2 ? { start, end: start + 2, text: "--", topic: byToken.get("--") } : undefined
  }
  for (const match of line.matchAll(expressionToken)) {
    const start = match.index
    const text = match[0]
    const end = start + text.length
    if (offset < start || offset > end || (offset === start && side < 0) || (offset === end && side > 0)) continue
    const topic = byToken.get(text.toLowerCase()) ?? (/^\d|^½/.test(text) ? referenceTopics.find((doc) => doc.title === "Numerals") : undefined)
    return { start, end, text, topic }
  }
}

export function leanReference(declaration: LeanDeclaration): ReferenceDoc {
  const argumentsList = declaration.parameters.filter((parameter) => parameter.role === "explicit")
  return {
    id: "lean/" + declaration.name, title: declaration.name, kind: "Lean declaration",
    summary: declaration.summary?.trim() || "Declaration from the selected Lean runtime.",
    signature: declaration.signature, parameters: declaration.parameters,
    result: { label: "Result", type: declaration.result },
    examples: [{ code: "Use Lean " + declaration.name + (argumentsList.length ? " with " + argumentsList.map(({ name }) => `(${name})`).join(", ") : "") + ".",
      label: argumentsList.length ? "Apply the declaration to explicit arguments from your context. Lean infers implicit arguments and instances when it can." : "Use the declaration when its result matches the current goal." }],
  }
}

export function referenceSearch(doc: ReferenceDoc) {
  return [doc.title, doc.syntax, doc.kind, doc.summary].filter(Boolean).join(" ").toLowerCase()
}
