import { ArrowRight, BookOpen } from "lucide-react"
import type { ReferenceDoc } from "../proofReference"
import { MathFormula } from "./MathFormula"
import { Button } from "./ui/workspace"

export function ReferenceArticle({ doc, preview = false, openEntry }: {
  doc: ReferenceDoc
  preview?: boolean
  openEntry?: () => void
}) {
  const Heading = preview ? "h3" : "h1"
  const SectionHeading = preview ? "h4" : "h2"
  return <article className={preview ? "reference-article reference-preview" : "reference-article"}>
    <header>
      <div className="reference-kind"><BookOpen size={13} /> {doc.kind}</div>
      <Heading>{doc.title}</Heading>
      <p>{doc.summary}</p>
    </header>
    {doc.formula && !preview && <div className="reference-formula"><MathFormula {...doc.formula} /></div>}
    {doc.syntax && <section>
      <SectionHeading>{doc.signature ? "ProofScript reference" : "Syntax"}</SectionHeading>
      <pre><code>{doc.syntax}</code></pre>
    </section>}
    {!!doc.transitions?.length && <section>
      <SectionHeading>Goal transformation</SectionHeading>
      <div className="reference-transitions">
        {doc.transitions.map((transition) => {
          const [, formula, condition] = transition.match(/^(.+?)\s*\((when .+|we have .+|determined by .+)\)$/) ?? ["", transition, ""]
          return <div key={transition}><MathFormula text={formula} wrap />{condition && <small>{condition}</small>}</div>
        })}
      </div>
      {!preview && <p>Γ is the local context. ⊢ marks the goal. Π is a dependent function type. ⇒ shows the result of the step, | separates goals, ∅ means the goal is closed, and ≡ means Lean can compute both expressions to the same form.</p>}
    </section>}
    {doc.signature && <section>
      <SectionHeading>Lean signature</SectionHeading>
      <pre><code>{doc.signature}</code></pre>
    </section>}
    {!!doc.parameters?.length && <section>
      <SectionHeading>Parameters</SectionHeading>
      <dl className="reference-parameters">{doc.parameters.map((parameter, index) => <div key={index}>
        <dt><code>{parameter.name} : {parameter.type}</code> <small>{parameter.role}</small></dt>
        {parameter.description && <dd>{parameter.description}</dd>}
      </div>)}</dl>
    </section>}
    {doc.result?.type && <section>
      <SectionHeading>{doc.result.label}</SectionHeading>
      <pre><code>{doc.result.type}</code></pre>
    </section>}
    {doc.definition && <section>
      <SectionHeading>Definition body</SectionHeading>
      <pre><code>{doc.definition}</code></pre>
    </section>}
    <section>
      <SectionHeading>{doc.examples.length === 1 ? "Example" : "Examples"}</SectionHeading>
      {(preview ? doc.examples.slice(0, 1) : doc.examples).map(({ code, label }) => <div className="reference-example" key={code}>
        <pre><code>{code}</code></pre>
        <p>{label}</p>
      </div>)}
    </section>
    {!preview && doc.notes?.length ? <section>
      <h2>Notes</h2>
      {doc.notes.map((note) => <p className="reference-note" key={note}>{note}</p>)}
    </section> : null}
    {openEntry && <Button variant="outline" onClick={openEntry}>Open in editor <ArrowRight size={14} /></Button>}
  </article>
}
