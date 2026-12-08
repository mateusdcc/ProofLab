import { BookOpen, Search } from "lucide-react"
import { useDeferredValue, useMemo } from "react"
import type { Binder, Deck, Entry } from "../deck"
import type { MathNotation } from "../leanNotation"
import { proofObjects } from "../proofObjects"
import { referenceTopics, type ReferenceDoc } from "../proofReference"
import { entryReference } from "../proofSymbols"
import { searchProofObjects } from "../semanticSearch"
import { MathFormula } from "./MathFormula"
import { Button } from "./ui/workspace"

export function SemanticSearch({ query, updateQuery, goal, shape, context, deck, entry, verified, notation, openDoc, openHelp }: {
  query: string; updateQuery: (query: string) => void
  goal: string; shape?: string; context: Binder[]; deck: Deck; entry: Entry
  verified: readonly string[]; notation: MathNotation
  openDoc: (doc: ReferenceDoc) => void; openHelp: () => void
}) {
  const deferredQuery = useDeferredValue(query)
  const book = useMemo(() => deck.entries.slice(0, deck.entries.indexOf(entry))
    .filter((item) => item.goal && (item.library || item.worked || item.proof || verified.includes(item.id)))
    .map((item) => ({ id: item.id, type: item.goal ?? "", premises: item.hypotheses ?? [] })), [deck, entry, verified])
  const result = useMemo(() => searchProofObjects(deferredQuery, goal, shape, context, book), [deferredQuery, goal, shape, context, book])

  return <div className="inspector-catalog semantic-search">
    <div>
      <label className="inspector-search"><Search size={14} />
        <input type="search" value={query} onChange={(event) => updateQuery(event.target.value)}
          placeholder="goal relates to any" aria-label="Semantic symbol search" />
      </label>
      <div className="semantic-search-tools">
        <Button onClick={() => updateQuery("goal relates to any")} className="icon-button" title="Search from the current goal">Current goal</Button>
        <Button onClick={openHelp} className="icon-button" title="Open semantic search documentation"><BookOpen size={13} /> Query guide</Button>
      </div>
      {result.error && <p className="inspector-empty" role="status">{result.error}</p>}
    </div>
    <div className="inspector-catalog-list" aria-label="Semantic search results" aria-busy={query !== deferredQuery}>
      {!!result.hits.length && result.hits.map((hit, index) => {
        const item = hit.scope === "book" && deck.entries.find((candidate) => `[${candidate.id}]` === hit.title)
        const doc = item ? entryReference(deck, item, entry, verified) : referenceTopics.find((doc) => doc.title === hit.reference)
        return <section className="semantic-hit" key={hit.title + hit.scope + index}>
          <div className="semantic-hit-heading">
            {doc ? <button onClick={() => openDoc(doc)}>{hit.title}</button> : <strong>{hit.title}</strong>}
            <small>{hit.scope === "book" ? "Book" : hit.scope === "goal" ? "Goal" : hit.title.startsWith("[") ? "Local context" : "Hypothesis"}</small>
          </div>
          <p>{hit.detail}</p>
          {hit.input && <div className="semantic-formula"><MathFormula text={hit.input} notation={notation} wrap /></div>}
          {hit.output && hit.output !== hit.input && <div className="semantic-formula"><MathFormula text={"⇒ " + hit.output} notation={notation} wrap /></div>}
          {hit.code && <pre>{hit.code}</pre>}
        </section>
      })}
      {!result.hits.length && !result.error && <p className="inspector-empty">
        {goal || query ? "No rules or declarations match this query." : "Type an object name to explore its rules."}
      </p>}
      {result.from && result.from !== "any" && <p className="inspector-empty">Input · {proofObjects[result.from].label}</p>}
    </div>
  </div>
}
