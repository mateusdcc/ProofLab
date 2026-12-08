# Semantic search

Search the inspector by the shape of a proposition or by the transition you want. The search uses ProofScript rules, the checked context at the cursor, and available earlier book declarations.

## Write a query

```text
input relates to output
```

- An input or output is an object name such as `forall_quantification`, `exists_quantification`, `implication`, `conjunction`, or `atomized`. Short forms such as `forall`, `exists`, and `iff` work too.
- `relates to` is directional. It asks whether a rule takes something of the input shape and produces something of the output shape.
- `goal` stands for the current target’s outer form. `any` matches any result. A single object name is shorthand for asking what it relates to. You can also look up a name such as `[rule]` or a step such as `Witness`.
- Add `in goal` for steps on the target, `in context` for rules and facts used from the context, `in book` for earlier declarations, or `in steps` for built-in rules.

## Find universal specialization

```text
forall_quantification relates to atomized in context
```

For $h : \forall x : A, P(x)$, supplying $a : A$ gives $P(a)$. That is an atomic proposition. If it is the target, you can close it with `Use [h] with (a).`.

If instead you have $rule : \forall x : A, P(x) \to Q(x)$, the first result is an **implication**. The search can show this intermediate type and a route to its conclusion with the additional premise.

```text
forall_quantification relates to implication in context
goal relates to any
```

Once you have $a : A$ and $ha : P(a)$ and the target is $Q(a)$, the current-goal query can show `Use [rule] with (a), (ha).`. The result displays its input and output types so you can see why it fits.

## Work with an existential

```text
exists_quantification relates to atomized in goal
exists_quantification relates to atomized in context
```

The first query finds **Witness**. The second finds **Take**. If the predicate has an outer conjunction or implication, search for that shape as the result.

## Interpret results

A built-in result describes a rule schema. A result labeled **Local context** refers to names currently in scope. **Book** matches compare the shapes of a declaration’s premises and conclusion. Exact local suggestions use the visible types and are still checked by Lean when written in the editor. Search does not automatically unfold arbitrary definitions or index the whole Lean library.

For deeper Lean searches, [Loogle](https://github.com/nomeata/loogle) accepts Lean type patterns. [LeanSearchClient](https://github.com/leanprover-community/LeanSearchClient) connects Lean to natural-language and proof-state search services. ProofLab’s search works locally with your book and the current proof.
