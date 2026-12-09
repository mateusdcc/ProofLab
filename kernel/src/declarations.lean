open Lean Meta Elab Command

private def isCandidate (name : Name) (info : ConstantInfo) : Bool :=
  !name.isInternal && !isPrivateName name &&
    match info with
    | .thmInfo _ | .axiomInfo _ | .ctorInfo _ | .recInfo _ => true
    | _ => false

private def describe (name : Name) (type : Expr) (summary : Option String) : MetaM Json := do
  let signature ← ppExpr type
  let (parameters, result) ← forallTelescope type fun parameters result => do
    let rows ← parameters.mapM fun parameter => do
      let decl ← parameter.fvarId!.getDecl
      let ty ← ppExpr decl.type
      let mode := match decl.binderInfo with
        | .default => "explicit"
        | .implicit => "implicit"
        | .strictImplicit => "strict implicit"
        | .instImplicit => "instance"
      return Json.mkObj [("name", toJson decl.userName.eraseMacroScopes.toString), ("type", toJson (ty.pretty 100)),
        ("role", toJson mode)]
    return (rows, (← ppExpr result).pretty 100)
  return Json.mkObj [("name", toJson name.toString), ("signature", toJson (signature.pretty 100)),
    ("summary", toJson summary), ("parameters", toJson parameters), ("result", toJson result)]

private def directions (name : Name) (type : Expr) (query : String) (exact : Bool) : MetaM (Array Json) :=
  forallTelescope type fun parameters result => do
    -- Field notation needs a proof of the equivalence before it can project a direction.
    if !(← parameters.allM fun p => return (← p.fvarId!.getDecl).binderInfo != .default) then
      return #[]
    let_expr Iff left right := result.consumeMData | return #[]
    let mut docs := #[]
    for (suffix, premise, conclusion, summary) in #[
        ("mp", left, right, "Forward direction of the equivalence. Supply a proof of its left side."),
        ("mpr", right, left, "Backward direction of the equivalence. Supply a proof of its right side.")] do
      let projection := name.str suffix
      let selected := if exact then query == projection.toString else query.isPrefixOf projection.toString
      if selected then
        let signature ← withLocalDeclD `h premise fun h => mkForallFVars (parameters.push h) conclusion
        docs := docs.push (← describe projection signature (some summary))
    return docs

elab "#prooflab_lookup " query:str exact?:(" exact")? : command => do
  let env ← getEnv
  let query := query.getString
  let name := query.toName
  let mut entries := #[]
  if let some info := env.find? name then
    if !name.isInternal && !isPrivateName name then
      entries := entries.push (name, info)
  if exact?.isNone && query.length >= 2 then
    let namespaceName := name.getPrefix
    for (candidate, info) in env.constants do
      if entries.size >= 24 then break
      if candidate != name && namespaceName.isPrefixOf candidate &&
          isCandidate candidate info && query.isPrefixOf candidate.toString then
        entries := entries.push (candidate, info)
  let docs ← entries.mapM fun (name, info) => do
    let summary ← findDocString? env name
    liftTermElabM <| describe name info.type summary
  let parts := query.splitOn "."
  let base := if !exact?.isSome || ["mp", "mpr"].contains (parts.getLast?.getD "") then
    (String.intercalate "." parts.dropLast).toName else name
  let mut docs := docs
  for candidate in (if base != name then #[name, base] else #[name]) do
    if let some info := env.find? candidate then
      if isCandidate candidate info then
        docs := docs ++ (← liftTermElabM <| directions candidate info.type query exact?.isSome)
  logInfo (toJson docs).compress

section Applications
open Lean.Elab.Tactic

private def fillFromContext (goal : MVarId) (depth : Nat) : MetaM Unit := do
  if ← goal.isAssigned then return
  if ← goal.assumptionCore then return
  let depth + 1 := depth | throwError "No matching local fact"
  goal.withContext do
    let_expr And _ _ := ← whnf (← goal.getType) | throwError "No matching local fact"
    for premise in ← goal.applyConst ``And.intro do
      fillFromContext premise depth

private def tryApplication (goal : MVarId) (name : String) : TacticM Json :=
  goal.withContext do
    let rule ← Term.withoutErrToSorry <| Term.elabTerm (mkIdent name.toName) none
    let target ← goal.getType
    let shadow ← mkFreshExprMVar (some target)
    let premises ← shadow.mvarId!.apply rule
    if premises.length > 8 then throwError "Too many missing arguments"
    Term.synthesizeSyntheticMVarsNoPostponing
    for premise in premises do
      fillFromContext premise 3
    Term.synthesizeSyntheticMVarsNoPostponing
    let proof ← instantiateMVars shadow
    if proof.hasExprMVar then throwError "The application is incomplete"
    let args := proof.getAppArgs.extract rule.getAppNumArgs proof.getAppNumArgs
    let explicit ← forallTelescopeReducing (← inferType rule) fun params _ =>
      args.mapIdxM fun index arg => do
        let binder ← params[index]!.fvarId!.getDecl
        if binder.binderInfo == .default then
          return some ((← ppExpr arg).pretty 1000)
        return none
    let args := explicit.filterMap id
    -- Check the exact term that the suggestion will insert, with the same expected type.
    let text := name ++ String.join (args.toList.map fun arg => s!" ({arg})")
    let parsed ← ofExcept <| Parser.runParserCategory (← getEnv) `term text
    let checked ← Term.withoutErrToSorry <| Term.elabTermEnsuringType parsed target
    Term.synthesizeSyntheticMVarsNoPostponing
    if (← instantiateMVars checked).hasExprMVar then throwError "The suggestion is incomplete"
    return Json.mkObj [("name", toJson name), ("args", toJson args)]

elab "prooflab_internal_try_rules " names:str : tactic => do
  let some goal := (← getGoals).head? | return
  let mut suggestions := #[]
  for name in names.getString.splitOn "," do
    try
      let suggestion ← withoutModifyingState <| tryApplication goal name
      suggestions := suggestions.push suggestion
    catch _ => pure ()
  logInfo (Json.arr suggestions).compress

end Applications
