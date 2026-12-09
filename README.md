# ProofLab

ProofLab is a local Tauri workspace for working through an ordered deck of definitions and propositions. Write one proof step at a time in ProofScript and inspect the generated Lean, local context, goals, and diagnostics. Proof drafts and deck progress are stored on this machine.

## Run

Use Rust, Node.js, and [Lean 4 through Elan](https://lean-lang.org/install/). ProofLab has been tested with Lean 4.36.0. On macOS a source build also requires the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/#macos).

```sh
npm ci
npm run tauri dev
```

The desktop build is available through `npm run tauri build`. For a local browser development preview, use `npm run dev` and open `http://127.0.0.1:1420`. Stop that preview before starting Tauri in development mode.

**Open deck** accepts an ordered TOML file. **Check proof** runs a check and enables model translation when a justification needs it. The goal inspector updates when you finish a step with a period or open an induction case with a colon. While you type an unfinished step, it shows the goal at the start of that line. The keyword menu remains available as you type. Use `⌘K` or `Ctrl+K` for the command palette and `⌘P` or `Ctrl+P` for symbols. The right-hand **Generated Lean** tab shows the source produced by ProofScript.

## Documentation and inspector

Hover a keyword, mathematical operator, or named reference in the editor to see its meaning and an example. Press F1 at the caret for the same help from the keyboard. Use **Open documentation** to keep it in an editor tab. You can also choose **ProofScript documentation** from the command palette. Point to a result or move through the list with the arrow keys to preview it, then click or press Enter to open a tab.

The right inspector keeps the active Lean goal in **Goals**. **Symbols** includes the local context, definitions, and ProofScript reference. **Propositions** lists the deck’s theorems and propositions in order and indicates where they can be cited. **Lean** shows the generated source.

## Books and marketplace

Open **Marketplace** to browse the GitHub catalog, see a book’s prerequisites, and install it with its required books. Use the book switcher to return to any installed book. Drafts and verified exercises belong to the book where they were written, including when that book appears as a prerequisite.

The default catalog is `mateusdcc/prooflab-marketplace`. Use **Settings → Marketplace** to enter any public GitHub repository with `catalog.json` at the root of its default branch. ProofLab downloads public manifests and TOML decks from the pinned commits in that catalog. It installs the complete dependency graph in order and checks cited proofs with Lean. [Marketplace repository](https://github.com/mateusdcc/prooflab-marketplace)

For a book that needs real numbers, finite sums and products, or Mathlib tactics, use the **Install Mathlib runtime** button. ProofLab installs a pinned Mathlib 4.36.0 project in `~/.local/share/prooflab/mathlib` or under your `XDG_DATA_HOME`. For a separately prepared project, set `PROOFLAB_MATHLIB_PROJECT` before launching. [Mathlib cache documentation](https://github.com/leanprover-community/mathlib4/tree/v4.36.0#downloading-cached-build-files)

The shared authoring skill and validator document book structure, prerequisites, and how to keep exercise solutions out of a release.

```sh
npx skills add mateusdcc/prooflab-book-authoring --skill prooflab-book-author
```

[Book authoring toolkit](https://github.com/mateusdcc/prooflab-book-authoring)

## Deck format

Open **Point-set topology** in the book switcher for a guided sequence on sets, topologies, interior, closure, and continuity. See the [book walkthrough](books/topology/README.md).

Open **Natural Numbers** from the command palette for a guided sequence of 48 exercises. Each exercise puts its proof guide above an empty editor. Later exercises can cite the proofs you completed earlier in the deck.

Start with [Foundations](examples/foundations.toml) for 18 exercises and six worked examples. Worked examples have a book icon and come with a proof you can edit and inspect. Deck progress counts the exercises. Repeated `[[entries]]` tables specify the order. A theorem or proposition has a formal `goal`, optional typed `variables` and `hypotheses`, and an optional starter `proof`. A definition supplies a Lean `signature` and `value`. The `statement` field is the display text. An optional `latex` field provides exact MathJax notation, and `worked = true` labels a completed starter proof as a worked example. Keep the display statement consistent with the formal goal and hypotheses.

The optional `guidance` field displays an exercise's docstring above the editor. Separate paragraphs with a blank line and enclose inline ProofScript in backticks. See the [Natural Numbers deck](examples/natural-numbers.toml) for examples.

A deck definition can give its mathematical name with `symbol = "TopologyOn"`. Use the name in expressions and the entry ID in bracketed references.

A deck definition can set `notation = '$1 \oplus $2'` to render applications in goals and local hypotheses. The numbered arguments correspond to the definition’s Lean parameters.

Hover rendered notation to see its Lean spelling. When editing a mathematical argument, completion offers names from the deck and terms already present in the checked goal or hypotheses. In `Rewrite [rule] with (…)` it also shows the name and type of the current explicit parameter.

Reference pages display Lean signatures, ordered parameters, and conclusions. A deck author can explain individual parameters with `parameter_docs = { a = "The left operand." }` and supply a ProofScript example with `usage` and `usage_note`.

Set `library = true` on a reusable theorem with a shipped ProofScript proof to distinguish it from an exercise. Later proofs can cite the rule, and Lean rechecks its shipped proof. Use `Use Lean qualifiedName.` to cite an available Lean declaration explicitly, for example when implementing a library rule from Mathlib.

```toml
title = "Equations"

[[entries]]
id = "solve_linear"
kind = "theorem"
title = "Solve a linear equation"
statement = "2x + 3 = 4 ⟹ x = ½"
latex = '2x+3=4\;\Longrightarrow\;x=\frac{1}{2}'
goal = "x = 1 / 2"
variables = [{ id = "x", type = "Rat" }]
hypotheses = [{ id = "H1", type = "2 * x + 3 = 4" }]
```

This ProofScript proves the example over the rational numbers.

```text
From [H1], we have 2x + 3 = 4.

To show [S1]: 2x = 1.
  From [H1], algebraically.

From [S1], therefore, algebraically, x = 1 / 2.
```

Indent a subgoal body by two spaces. Its identifier becomes a local fact when the body ends. Other forms include `Use [H1].`, `Apply [H1].`, `Rewrite [H1].`, `Unfold [even].`, `Introduce h.`, `Witness 0.`, `Split.`, `By assumption.`, `By reflexivity.`, and `By simplification.`. References can point to eligible locals or earlier deck entries. Use `Take [H1] apart as hLeft, hRight.` to name the parts of a conjunction or an existential hypothesis. `Left.` and `Right.` select a disjunct. `By square nonnegativity.` proves that an integer square is nonnegative. Earlier propositions used as lemmas must verify. A definition named `even` is emitted as `prooflab_even` for use in formal terms.

Use `Cases on [H].` on a disjunction and give each indented branch its own assumption with `Case left as [hLeft]:` and `Case right as [hRight]:`. For a conjunction or equivalence, `Split.` supports named branches. Use `with (argument), …` on `Apply`, `Use`, `Exact`, or `Rewrite` to supply explicit arguments.

## Local translation

Install and start [Ollama](https://ollama.com/) and download the default model.

```sh
ollama pull hf.co/mradermacher/Kimina-Prover-RL-0.6B-GGUF:Q4_K_M
```

This is the [484 MB quantization](https://huggingface.co/mradermacher/Kimina-Prover-RL-0.6B-GGUF) of [Kimina-Prover-RL-0.6B](https://huggingface.co/AI-MO/Kimina-Prover-RL-0.6B), a Lean-specialized model. On a step such as `From [H1], by propositional reasoning.`, ProofScript resolves the reference and sends the model a typed context. The model selects from a fixed list of Lean tactics. Lean checks the generated step, and a rejected tactic can trigger one retry with Lean's diagnostic. Lean-checked translations are cached locally and rechecked when you reopen the proof. The model runs through the local Ollama server and is downloaded separately from the app. Set `PROOFLAB_MODEL` before launching to select another installed model.

## Kernel

[`kernel/`](kernel/) is a standalone Rust crate with its own local Git repository. The application links it through a Cargo path dependency and tracks its source so a checkout of ProofLab can build offline with cached dependencies. It owns parsing, scoping, Lean code generation, model translation, and proof verification. It provides a JSON checker and a ProofScript language server for other editors.

```sh
cargo build -p prooflab-kernel
cargo run -q -p prooflab-kernel --bin prooflab-lsp
```

The LSP serves syntax diagnostics, keyword and argument completions, and checked inline suggestions over stdio. Set `initializationOptions.deck` to the deck TOML and `initializationOptions.active` to the theorem ID to supply goal context to a standalone editor. The desktop editor calls the same kernel through Tauri IPC. Lean core is the default runtime. Set `PROOFLAB_LEAN` to select a core Lean executable explicitly.
