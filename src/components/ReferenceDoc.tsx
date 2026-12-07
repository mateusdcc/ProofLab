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
      <SectionHeading>Syntax</SectionHeading>
      <pre><code>{doc.syntax}</code></pre>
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
