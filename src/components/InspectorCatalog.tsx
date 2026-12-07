import { useState } from "react"
import { ArrowUpRight, BookOpen, Braces, Search, Target } from "lucide-react"
import type { Binder, Deck, Entry, Subgoal } from "../deck"
import { referenceGroups, referenceSearch, referenceTopics, type ReferenceDoc } from "../proofReference"
import { bindingReference, entryReference } from "../proofSymbols"

type CatalogItem = { doc: ReferenceDoc; detail: string; aliases?: readonly string[] }

type CatalogProps = {
  deck: Deck
  active: Entry
  subgoals: Subgoal[]
  context: Binder[]
  verified: readonly string[]
  openDoc: (doc: ReferenceDoc) => void
}

export function InspectorCatalog({ mode, deck, active, subgoals, context, verified, openDoc }: CatalogProps & {
  mode: "symbols" | "propositions"
}) {
  const [query, setQuery] = useState("")
  const search = query.trim().toLowerCase()
  const definitions = deck.entries.filter((entry) => entry.kind === "definition")
  const propositions = deck.entries.filter((entry) => entry.kind !== "definition")
  const sections = [...new Set(propositions.map((item) => item.section))]
  const groups: { name: string; docs: CatalogItem[] }[] = mode === "propositions" ? sections.map((section) => ({
    name: section,
    docs: propositions.filter((item) => item.section === section).map(deckItem),
  })) : [
    { name: "Local context", docs: context.map((binder) => ({ doc: bindingReference(deck.key, active, binder, subgoals), detail: binder.type })) },
    { name: "Named subgoals", docs: subgoals.filter((goal) => !goal.case && !context.some((binder) => binder.id === goal.label)).map((goal) => ({
      doc: bindingReference(deck.key, active, { id: goal.label, type: goal.target }, subgoals), detail: "Declared on line " + goal.line,
    })) },
    { name: "Definitions", docs: definitions.map(deckItem) },
    ...referenceGroups.map((group) => ({
      name: group,
      docs: referenceTopics.filter((doc) => doc.group === group).map((doc) => ({ doc, detail: "", aliases: doc.tokens })),
    })),
  ]
  const visible = groups.map(({ name, docs }) => ({
    name,
    docs: docs.filter((item) => !search || [referenceSearch(item.doc), item.detail, item.doc.entryId, ...(item.aliases ?? [])].join(" ").toLowerCase().includes(search)),
  })).filter(({ docs }) => docs.length)

  function deckItem(entry: Entry) {
    const doc = entryReference(deck, entry, active, verified)
    return { doc, detail: doc.notes?.[0].split(".")[0] ?? "" }
  }

  return <div className="inspector-catalog">
    <label className="inspector-search">
      <Search size={14} />
      <input type="search" value={query} onChange={(event) => setQuery(event.target.value)}
        placeholder={mode === "symbols" ? "Filter symbols…" : "Filter propositions…"}
        aria-label={mode === "symbols" ? "Filter symbols" : "Filter propositions"} />
    </label>
    <div className="inspector-catalog-list">
      {visible.map(({ name, docs }) => <section className="inspector-group" key={name}>
        <h3>{name}</h3>
        {docs.map(({ doc, detail }) => {
          const Icon = doc.kind === "Definition" ? Braces : doc.entryId ? Target : BookOpen
          return <button className="inspector-result" key={doc.id} onClick={() => openDoc(doc)}>
            <Icon size={14} className={doc.kind === "Definition" ? "definition-icon" : undefined} />
            <span><strong>{doc.title}</strong>{detail && <small>{detail}</small>}</span>
            <ArrowUpRight size={13} className="inspector-result-link" />
          </button>
        })}
      </section>)}
      {!visible.length && <p className="inspector-empty">{search ? "No matches." : mode === "propositions" ? "This deck has no propositions." : "No symbols to show."}</p>}
    </div>
  </div>
}
