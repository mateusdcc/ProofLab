# Proof objects

A target is a proposition of type $\mathrm{Prop}$. Its **outer form** is the construction you would handle first. For $P \to (Q \land R)$, that form is an implication. Introduce $P$ before splitting the conjunction.

## Quantifiers

**`forall_quantification`** is $\forall x : A, P(x)$. To prove it, use **Introduce** to name an arbitrary $x$. To use a hypothesis of that type, specialize it with a value $a : A$. You get $P(a)$, which may still be an implication or another quantified statement.

**`exists_quantification`** is $\exists x : A, P(x)$. Use **Witness** when this is the target and **Take** when it is a fact you already have. The former asks you to prove the predicate at a particular value. The latter gives you a value and an existing proof.

## Connectives

**`implication`** is $P \to Q$. For a target, name a proof of $P$ with **Introduce**. For a fact whose conclusion matches the target, **Apply** leaves $P$ as a new goal.

**`conjunction`** is $P \land Q$. **Split** opens both targets. **Take** opens both components of an existing proof.

**`disjunction`** is $P \lor Q$. **Left** or **Right** chooses an alternative to prove. **Cases on** reasons from both possible alternatives of a known disjunction.

**`equivalence`** is $P \leftrightarrow Q$. **Split** opens `Case forward:` and `Case backward:`.

**`negation`** is $\neg P$, which Lean treats as $P \to \mathrm{False}$. **Introduce** assumes $P$ and leaves $\mathrm{False}$.

## Relations and atomic propositions

**`equality`** is $s = t$. **Rewrite** substitutes equal expressions. **By reflexivity** closes the goal when Lean computes both sides to the same expression.

**`inequality`** covers order comparisons and disequality. The carrier type and hypotheses determine which arithmetic methods apply.

**`atomized`** means an outer form with no recognized connective, quantifier, or relation, such as $P(a)$. It can have a complex internal definition. Atomic propositions can still require mathematical work.

## Values, predicates, and proofs

- $a : A$ is a value of type $A$.
- $P : A \to \mathrm{Prop}$ is a predicate that takes a value and returns a proposition.
- $h : P(a)$ is a proof of that proposition.
- `function` and `sort` describe forms such as $A \to \mathrm{Prop}$ and $\mathrm{Type}$. `closed` is a search result for a step that discharges a goal.

## Goal transformations

$\Gamma$ is the collection of available local names. $\Gamma \vdash P$ says that $P$ is the goal in that context. An arrow $\Longrightarrow$ in the reference shows how a proof step changes that state. A vertical bar separates obligations. $\varnothing$ indicates that none remain.
