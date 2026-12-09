# Point-set topology

Open **Point-set topology** in the book switcher. Work through the Navigator in order. The book assumes you can read membership, implication, and quantifiers. The early examples explain how to turn those statements into ProofScript steps. Earlier exercises sometimes become lemmas for later ones. The guide names those dependencies when they first matter.

## Sets and functions

Distinguish a point, a set of points, and a family of sets. For $x \in U \in F$, each membership has a different type. Membership in a family union asks you to produce a set as a witness. Membership in a preimage asks you to apply a function to a point.

Read **Read equality point by point** for the two directions of set extensionality. In the next exercises, decide which membership to unpack and which witness or alternative to choose. The proof scripts use the same moves as the pointwise arguments on paper.

## Topologies and open sets

A topology on $X$ is a family $T$ of subsets of $X$. It contains the empty and whole sets and is closed under binary intersections and arbitrary unions. Open sets are members of $T$. The book derives its named rules from these axioms. You can read those derivations before using the rules.

| Rule | What it needs | What it gives |
| --- | --- | --- |
| `[topology_open_empty]` | A topology $T$ | The empty set is open |
| `[topology_open_whole]` | A topology $T$ | The whole set is open |
| `[topology_open_intersection]` | A topology and two open sets | Their intersection is open |
| `[topology_open_union]` | A topology and a proof for each member of a family | The union of that family is open |

Use `Apply [rule] using [fact], [otherFact].` to cite the rule and give the facts you have. Unfilled premises appear as goals. In the union rule, the premise is itself a universal statement. Prove it by introducing an arbitrary member of the family and showing it is open.

## Interior, closed sets, and closure

An interior point has an open neighborhood contained in the set. Proving that the interior itself is open requires collecting those neighborhoods into a family. A closure point belongs to every closed superset. This time, you prove membership by working with an arbitrary test set.

A local definition lets you name the mathematical object you would introduce on paper. For instance:

```text
Define [F] : Set (Set X) := {U | U ∈ T ∧ U ⊆ A}.
```

Here `F` names a family for the rest of the current proof scope. It carries no additional hypothesis. Use `To show` when you need to prove a new fact about it.

## Continuity

The open-set definition of continuity travels backwards along functions. Track the codomain, intermediate space, and domain when proving composition. The expression `λ x ↦ g (f x)` builds the function that sends each point to its two successive images. A local function definition works like a local set definition:

```text
Define [composite] : X → Z := λ x ↦ g (f x).
```

These definitions are reusable mathematical expressions. Proof steps still justify each inference.

## Building new topologies

Prove closure under finite intersections by induction on the length of a prefix. Use the arithmetic method only for the index comparisons. Then build the pullback topology and prove its defining function continuous. For the arbitrary-union case, think about how to gather a whole family of witnesses in the codomain.

The book uses ProofScript throughout. It defines its topology, interior, closure, continuity, and pullback from sets and functions. ProofLab uses its Mathlib runtime for basic sets and Lean verification. No earlier book is required.
