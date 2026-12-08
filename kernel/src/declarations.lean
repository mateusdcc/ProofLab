import Lean.DocString
import Lean.Elab.Command
import Lean.Meta.Basic
open Lean Meta Elab Command

private def isCandidate (name : Name) (info : ConstantInfo) : Bool :=
  !name.isInternal && !isPrivateName name &&
    match info with
    | .thmInfo _ | .axiomInfo _ | .ctorInfo _ | .recInfo _ => true
    | _ => false

private def describe (name : Name) (info : ConstantInfo) : CommandElabM Json := do
  let summary ← findDocString? (← getEnv) name
  liftTermElabM do
    let signature ← ppExpr info.type
    let (parameters, result) ← forallTelescope info.type fun parameters result => do
      let rows ← parameters.mapM fun parameter => do
        let decl ← parameter.fvarId!.getDecl
        let ty ← ppExpr decl.type
        let mode := match decl.binderInfo with
          | .default => "explicit"
          | .implicit => "implicit"
          | .strictImplicit => "strict implicit"
          | .instImplicit => "instance"
        return Json.mkObj [("name", toJson decl.userName.toString), ("type", toJson (ty.pretty 100)),
          ("role", toJson mode)]
      return (rows, (← ppExpr result).pretty 100)
    return Json.mkObj [("name", toJson name.toString), ("signature", toJson (signature.pretty 100)),
      ("summary", toJson summary), ("parameters", toJson parameters), ("result", toJson result)]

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
  let docs ← entries.mapM fun (name, info) => describe name info
  logInfo (toJson docs).compress
