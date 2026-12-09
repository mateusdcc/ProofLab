# ProofScript kernel

This Rust crate parses ProofScript, resolves references, lowers proof steps to Lean 4, and checks them with Lean. It includes a JSON command-line checker and a stdio language server. Neither depends on the desktop editor.

```sh
cargo build --bins
cargo run --bin prooflab-lsp
```

The JSON checker reads one request from stdin. Provide the TOML deck in `deck`, the selected entry ID in `active`, and the current ProofScript text in `proof`. Optional `proofs` maps earlier entry IDs to drafts. Set `use_model` to enable local Ollama translation for that check. The response contains the verification status, source-linked diagnostics, generated Lean, and goal snapshots.

The checker requires Lean 4. It finds the Elan installation or uses the executable selected by `PROOFLAB_LEAN`. Ollama is optional. Set `PROOFLAB_MODEL` to override the default Kimina model.

A deck can set `runtime = "mathlib"` to select ProofLab’s curated Mathlib imports. You can install the runtime in the desktop app or create a trusted Lake project from [the pinned configuration](runtime/) and set `PROOFLAB_MATHLIB_PROJECT` to its path. The checker runs `lake env lean` for Mathlib decks. A library theorem has `library = true` and a shipped ProofScript proof, which the checker uses whenever a later proposition cites it.

Use `prooflab-check --inline` for the next-line endpoint. Send the same request with `proof` containing the lines before the caret and `indent` giving the spaces already on the current line. Optionally send the later lines in `following` so the edit can be checked against the rest of the proof. The response is a Lean-checked ProofScript line or JSON null.

The language server supports `textDocument/completion`, `textDocument/hover`, and `textDocument/inlineCompletion`. Pass the deck TOML and selected theorem ID in `initializationOptions.deck` and `initializationOptions.active` for goal-aware suggestions. Inline completion validates a proposed step with Lean and rejects proposals that leave the state unchanged.

## Request paths

The Tauri app calls the crate directly on a blocking thread. The browser development server keeps separate JSON checkers for live goals, full checks, and completion requests. The standalone language server keeps open documents in memory and dispatches its own requests.

```mermaid
flowchart LR
    App["Desktop editor"] --> IPC["Tauri commands"]
    Preview["Browser preview"] --> Vite["Vite server"]
    Vite --> Serve["prooflab-check --serve"]
    Shell["Terminal or book validator"] --> CLI
    Editor["External editor"] --> LSP["prooflab-lsp over stdio"]

    IPC --> Warm["check_warm"]
    Serve --> Warm
    CLI --> Check["check"]
    IPC --> Args["argument_completion"]
    Vite -->|"completion requests"| CLI
    CLI -->|"--arguments"| Args
    CLI -->|"--inline"| Inline["inline_completion"]
    LSP -->|"document notifications"| Lint["lint"]
    LSP -->|"completion"| Args
    LSP -->|"inline completion worker"| Inline

    Lint --> Compile["ProofScript compiler"]
    Warm --> Compile
    Check --> Compile
    Warm --> Lean["Persistent Lean frontend"]
    Check --> Once["One-shot Lean subprocess"]
    Args -->|"Lean declarations"| Warm
    Inline -->|"one or more calls"| Check
```

The language server runs syntax linting when an editor sends document changes. Completion uses the proof prefix and cursor position to select valid case headers, clauses, names, and structural proof steps. The desktop sends its existing checked goal and context when available. For `Use Lean`, the kernel queries declarations through the shared Lean runner. The same lookup supplies the hover signature and the explicit parameter type for the active argument. [Language server](src/bin/prooflab-lsp.rs) · [Contextual completion](src/contextual.rs) · [Lean declaration lookup](src/declarations.lean)

## One proof check

`check_inner` builds one Lean program per pass. It emits every definition preceding the active entry. For earlier theorems, it recursively follows references in the active proof and then emits the cited proofs in deck order. A library theorem supplies its shipped proof. Other earlier theorems use a supplied draft or fall back to their deck proof. The desktop app sends the active book’s dependency closure as a single TOML deck. [Request assembly](src/lib.rs) · [Book composition](../src/books.ts)

```mermaid
flowchart TD
    Request["Deck TOML, active entry, current proof, earlier drafts, options"] --> Parse["Parse the deck and validate entry IDs"]
    Parse --> Deps["Scan proof source for cited earlier theorems and follow references recursively"]
    Deps --> Prelude["Emit Lean imports and runtime options"]
    Prelude --> Earlier["Walk deck entries in order through the active entry"]
    Earlier --> Def["Normalize terms and emit definitions"]
    Earlier --> Cited["Compile the cited earlier theorems"]
    Def --> Active["Compile the active declaration"]
    Cited --> Active
    Active --> Audit["Append the active declaration's axiom check"]
    Audit --> Error{"ProofScript errors?"}
    Parse -->|"invalid request"| ReturnError["Return diagnostics"]
    Error -->|"yes"| ReturnError
    Error -->|"no"| Lean["Send the generated program to Lean"]
    Lean --> Assemble["Map output to ProofScript lines and assemble the result"]
    Assemble --> Review["Review model translations if any were used"]
    Review --> Retry{"Model enabled and a translation failed at its line?"}
    Retry -->|"first pass only"| Parse
    Retry -->|"otherwise"| Result["Return status, diagnostics, generated Lean, goals, and traces"]
```

Each pass reparses TOML and reconstructs the program, including the selected dependency proofs. Reference discovery scans the source for each candidate earlier declaration. The generated program carries source lines and trace phases back to the caller. A compiler error can return without a Lean check. [Dependency discovery](src/lib.rs) · [Reference scanning](src/language.rs)

## Compiling ProofScript

```mermaid
flowchart TD
    Text["ProofScript and available references"] --> Read["Read a line and compare its indentation with the scope stack"]
    Read --> Frame["Close finished scopes or open a case or named subgoal"]
    Frame --> Match{"Recognized proof step?"}
    Match -->|"built-in step"| Resolve["Resolve references and normalize mathematical terms"]
    Match -->|"open-ended justification"| Translate["Look up or request a Lean tactic"]
    Match -->|"syntax or scope error"| Diagnostic["Record a diagnostic for the source line"]
    Resolve --> Emit["Emit Lean syntax and source metadata"]
    Translate --> Emit
    Translate -->|"translation unavailable"| Pending["Record a diagnostic and emit skip"]
    Emit --> Probe["Insert the goal probes enabled for this check"]
    Pending --> Next{"More lines?"}
    Probe --> Next
    Diagnostic --> Next
    Next -->|"yes"| Read
    Next -->|"no"| Finish["Close remaining scopes and emit the final goal probe"]
```

The compiler uses an indentation stack to track hypotheses, named subgoals, and cases. For the active proof, ordinary checks emit before-step and scope-end goal snapshots via `trace_state`. With `trace_steps` enabled, the generated Lean also includes after-step snapshots, an explicit check for completed scopes, rewrite tracing for simplification steps, and a bounded reduction replay for reflexivity. Earlier cited proofs compile without these probes. The displayed Lean omits probes and the axiom audit. [ProofScript compiler](src/language.rs) · [Lean trace helpers](src/trace.lean)

## Lean execution and inspection

```mermaid
flowchart LR
    Program["Generated Lean program"] --> Mode{"Execution mode"}
    Mode -->|"editor"| Lane["Select a core lane or the shared Mathlib worker"]
    Lane --> Header{"Same runtime and imports?"}
    Header -->|"yes"| Previous["Use the previous Lean frontend snapshot"]
    Header -->|"no or no worker"| Start["Start a fresh Lean process"]
    Start --> Incremental
    Previous --> Incremental["Reuse unchanged imports and commands"]
    Incremental --> Reply["Read JSON diagnostics and traces from the worker"]
    Lane -->|"worker unavailable"| Files
    Mode -->|"one-shot"| Files["Temporary stdin, stdout, and stderr files"]
    Files --> Runtime{"Runtime"}
    Runtime -->|"core"| Core["lean --json --stdin"]
    Runtime -->|"Mathlib modules available"| Math["lake env lean --json --stdin"]
    Runtime -->|"Mathlib modules missing"| Unavailable["Return unavailable"]
    Core --> Work["Load imports, elaborate declarations, run tactics and goal probes"]
    Math --> Work
    Work --> Output["Wait for exit and read JSON messages"]
    Reply --> Map
    Output --> Map["Map positions to proof lines, scope depth, and trace phases"]
    Map --> Merge["Assemble diagnostics, goal snapshots, and step traces"]
    Map --> Axioms["Check axiom dependencies"]
    Merge --> Result["Classify the check and update case targets and completion"]
    Axioms --> Result
```

The desktop kernel starts up to two Lean workers on demand. Core goals and full checks have separate lanes. Mathlib shares one worker across proof, definition, and declaration requests to keep a single copy of its environment. Each process reuses a stable import header and the latest incremental snapshot. The kernel replaces it when the runtime or header changes and recycles it after 512 checks or when an idle sample finds at least 3 GiB of resident memory on macOS or Linux. The foreground worker exits after about one minute of inactivity and the secondary core worker after about 15 seconds. [Persistent runner](src/warm.rs) · [Lean frontend](src/worker.lean)

The worker and one-shot runner share diagnostic mapping and the axiom audit. Both runtimes pass `-j 1` and limit Lean to 4096 MB. The Lean response wait limit is 18 seconds for core and 45 seconds for Mathlib. Mathlib runtime setup prepares the pinned Lake project and downloads the selected modules’ build cache before checking. [One-shot runner and output mapping](src/lean.rs) · [Runtime setup](src/runtime.rs)

## Model translation and next-line suggestions

```mermaid
flowchart TD
    Cue["Open-ended justification, target, and available facts"] --> Key["Build a key from the model and translation input"]
    Key --> Hit{"Usable cached tactic?"}
    Hit -->|"yes"| Render["Render a tactic using an allowed reference"]
    Hit -->|"no and model enabled"| Ollama["Send a synchronous request to local Ollama"]
    Hit -->|"no and model disabled"| Skip["Keep the step pending"]
    Ollama --> Render
    Ollama -->|"request or response error"| Skip
    Render --> Lean["Include the tactic in the regular Lean check"]
    Lean --> Review["Review success or a Lean error on the translated line"]
    Review -->|"eligible result"| Save["Cache tactic choices"]
    Review -->|"Lean rejected the tactic"| Retry["Evict its cache entry and allow one feedback retry"]
    Retry --> Rebuild["Rebuild and recheck the program"]
```

The translation cache stores tactic choices in memory and on disk. Even a cache hit runs through Lean checking. Built-in steps go directly through the compiler. The automatic editor checks can reuse cached translations with `use_model = false`. The local Ollama request has a 20-second timeout. [Translation and cache](src/model.rs)

```mermaid
flowchart LR
    Prefix["Check the proof prefix and read its goal type"] --> Goal{"Usable open goal at the cursor?"}
    Goal -->|"no"| None["Return no suggestion"]
    Goal -->|"yes"| Candidates["Generate candidate steps from the goal"]
    Candidates --> Trial["Append one candidate and run a Lean proof check"]
    Trial -->|"no progress"| Next{"Another candidate?"}
    Trial -->|"goal changes or closes"| Suffix{"Later proof steps?"}
    Suffix -->|"yes"| Full["Run another check with the later text appended"]
    Full -->|"rejected"| Next
    Full -->|"accepted"| Suggest["Return the candidate"]
    Suffix -->|"no"| Suggest
    Next -->|"yes"| Trial
    Next -->|"no"| None
```

Inline completion disables model calls. It uses the goal type and local context to select candidates, then checks each candidate with Lean. The desktop menu and the LSP share the structural rules described in the reference. [Rule metadata](src/rules.json) The standalone language server, CLI, and Tauri command expose this path. The desktop editor’s argument menu uses the separate completion path that stays in Rust. [Inline completion](src/inline.rs)

## What runs while editing

```mermaid
sequenceDiagram
    participant Editor as Desktop editor
    participant Draft as Full proof scheduler
    participant Goals as Goal inspector scheduler
    participant Live as Live Lean worker
    participant Full as Full Lean worker
    Editor->>Draft: Draft changes
    Editor->>Goals: Selected prefix changes
    par Inspector check
        Note over Goals: Dispatch immediately and retain only the newest waiting prefix
        Goals->>Live: Check the prefix
        Live-->>Goals: Goal snapshots
    and Full proof check
        alt Finished prefix covers the draft
            Goals-->>Draft: Use the live result for verification
            Note over Draft: Skip the scheduled duplicate check
        else Full draft still needs checking
            Note over Draft: 320 ms debounce for automatic checks
            Draft->>Full: Check the full draft
            Full-->>Draft: Verification result and traces
        end
    end
```

After a period or block colon completes a line, the inspector can request the next goal immediately. While the next line is unfinished, the inspector follows the preceding verified prefix and keeps the last available goal during a check. With an empty prefix, the first automatic check warms the live worker. The app can also reuse an inspector snapshot when reopening an unchanged proposition. [Editor scheduling and snapshot reuse](../src/App.tsx)
