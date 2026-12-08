# ProofScript walkthrough

Open a proposition in the Navigator. Write one step per line, end it with a period, and indent a case or named subgoal by two spaces. The Lean inspector shows the new goal after a completed step.

## Read the inspector

**Target** is what remains to be proved. **Local context** contains the variables and facts you can use at the current line. If you move back to an earlier line, the inspector shows the state at that point. Hover a local name or a symbol in the target to see its type.

For a goal $P \to P$, name the assumed proof and use it.

```proofscript
Introduce h.
Use [h].
```

## Choose a step

- **Introduce** names an arbitrary value for a universal goal or a proof of the premise for an implication.
- **Use** closes the target with a fact of the required type. **Apply** matches a conclusion and opens any remaining premises.
- **Split** opens both parts of a conjunction or both directions of an equivalence.
- **Witness** provides a value for an existential goal. **Take** extracts a witness and its proof from an existential hypothesis.
- **Rewrite** changes a target or local fact using an equality. Hover over a keyword to open its examples.

## Type mathematical symbols

Type a backslash followed by a name, such as `\not`, `\or`, `\and`, `\forall`, or `\exists`. Press **Enter** to choose a completion, or **Space** after an exact name to insert the symbol and keep typing. The proof contains the mathematical character.

## Follow a goal through a proof

The tutorial’s “Carry a witness to a different predicate” starts with `some : ∃ x : A, P x`, `rule : ∀ x : A, P x → Q x`, and target $\exists x : A, Q(x)$.

```proofscript
Take [some] apart as a, ha.
Witness a.
Apply [rule] with (a).
Use [ha].
```

The first step gives $a : A$ and $ha : P(a)$. The second makes the target $Q(a)$. The third specializes the rule at $a$ and leaves $P(a)$ as the sole premise. The fourth closes it.

## Find the right rule

When you recognize a goal’s shape but cannot remember a command, open the inspector’s **Search** tab. Try `exists_quantification relates to atomized`. For the current proof obligation, try `goal relates to any`. Open **Semantic search** in this workspace for more examples.

## Read a book

Install a book from Marketplace or open a deck. Follow the book’s propositions in order. Definitions and available earlier rules appear in the Navigator and inspector. If a book ships its own walkthrough, it is saved alongside the installed book and can be read here offline.
