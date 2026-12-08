import Lean.Elab.Tactic.Basic
import Lean.Meta.PPGoal
import Lean.Meta.WHNF

namespace ProofLabTrace

open Lean Meta Elab Tactic

private partial def reduceOnce (e : Expr) : MetaM (Option (String × Expr)) := do
  let core := e.consumeMData
  if core != e then return some ("Annotation", core)
  if e.isHeadBetaTarget then return some ("β · Apply a function", e.headBeta)
  match e with
  | .letE _ _ value body _ => return some ("ζ · Substitute let binding", body.instantiate1 value)
  | .proj _ _ _ =>
    if let some next ← reduceProj? e then return some ("Projection", next)
  | _ => pure ()
  if let some next ← reduceRecMatcher? e then
    if next != e then return some (s!"ι · Reduce {e.getAppFn.constName!}", next.headBeta)
  if let some next ← unfoldDefinition? e then
    if next != e then return some (s!"δ · Unfold {e.getAppFn.constName!}", next)
  match e with
  | .app fn arg =>
    if let some (rule, next) ← reduceOnce fn then return some (rule, .app next arg)
    if let some (rule, next) ← reduceOnce arg then return some (rule, .app fn next)
  | .proj name field subject =>
    if let some (rule, next) ← reduceOnce subject then return some (rule, .proj name field next)
  | _ => pure ()
  return none

private def showEq (left right : Expr) : MetaM String := do
  return (← ppExpr (← mkEq left right)).pretty 100

private def replay (left right : Expr) : MetaM (Array Json) := do
  let mut left := left
  let mut right := right
  let mut rows := #[]
  for _ in [:12] do
    if left == right then break
    let before ← showEq left right
    let rule ← if let some (rule, next) ← reduceOnce left then
      left := next
      pure rule
    else if let some (rule, next) ← reduceOnce right then
      right := next
      pure rule
    else break
    let after ← showEq left right
    if before != after && after.length <= 1800 then
      rows := rows.push (Json.mkObj [("rule", toJson rule), ("expression", toJson after)])
  return rows

elab "prooflab_internal_reduce" : tactic => do
  let some goal := (← getGoals).head? | return
  goal.withContext do
    let target ← instantiateMVars (← goal.getType)
    let some (_, lhs, rhs) := target.eq? | return
    try
      let steps ← withoutModifyingState <| withTransparency .default <| replay lhs rhs
      unless steps.isEmpty do
        logInfo (Json.arr steps).compress
    catch _ => pure ()

elab "prooflab_internal_after" : tactic => do
  try
    let goals ← getGoals
    let states ← goals.mapM fun goal => goal.withContext do
      let target ← instantiateMVars (← goal.getType)
      let shape := match target.consumeMData with
        | .forallE _ _ body _ => if body.hasLooseBVars then "forall" else "implication"
        | target => match target.getAppFn.constName with
          | `Not => "negation"
          | `And => "and"
          | `Iff => "iff"
          | `Or => "or"
          | `Exists => "exists"
          | `Eq => "equality"
          | _ => ""
      return Json.mkObj [("text", toJson ((← ppGoal goal).pretty 100)), ("shape", toJson shape)]
    logInfo (toJson states).compress
  catch _ => pure ()

end ProofLabTrace
