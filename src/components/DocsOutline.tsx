import { BookOpen, PanelRightClose } from "lucide-react"
import type { DocHeading } from "./DocsWorkspace"
import { Button } from "./ui/workspace"

export function DocsOutline({ headings, close }: { headings: DocHeading[]; close: () => void }) {
  return <aside className="proof-pane docs-outline" aria-label="Documentation outline">
    <div className="panel-heading">
      <span>On this page</span><Button className="icon-button" aria-label="Hide documentation outline" onClick={close}><PanelRightClose size={15} /></Button>
    </div>
    <nav aria-label="Page headings">
      {headings.map((heading) => <button key={heading.id} className={heading.level === 3 ? "nested" : undefined}
        onClick={() => document.getElementById(heading.id)?.scrollIntoView({ block: "start" })}>
        <BookOpen size={12} />{heading.title}
      </button>)}
      {!headings.length && <p className="inspector-empty">This page has no sections.</p>}
    </nav>
  </aside>
}
