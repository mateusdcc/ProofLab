import Lean.Elab.Frontend

open Lean

unsafe def main : IO Unit := do
  Lean.initSearchPath (← Lean.findSysroot)
  let input ← IO.getStdin
  let output ← IO.getStdout
  let mut previous : Option Language.Lean.InitialSnapshot := none
  repeat
    let line ← input.getLine
    if line.isEmpty then break
    match Json.parse line >>= fromJson? (α := String) with
    | .error error => output.putStrLn (Json.mkObj [("failure", toJson error)]).compress
    | .ok code =>
      let context := Parser.mkInputContext code "<stdin>"
      -- An import clears this flag. Check requests can have different headers,
      -- for example when switching between a definition and a traced proof.
      Lean.enableInitializersExecution
      let snapshot ← Language.Lean.process (fun header => pure (.ok {
        imports := header.imports
        isModule := header.isModule
        mainModuleName := `_stdin
        opts := Elab.async.set {} true
      })) previous { context with }
      let messages ← (Language.toSnapshotTree snapshot).foldM (init := #[]) fun messages node =>
        node.diagnostics.msgLog.unreported.foldlM (init := messages) fun acc message => do
          if message.isSilent then return acc
          return acc.push (← message.toJson)
      output.putStrLn (toJson messages).compress
      previous := some snapshot
    output.flush
