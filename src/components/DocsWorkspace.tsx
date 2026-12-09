import { useLayoutEffect, useMemo, useRef } from "react"
import Markdown from "react-markdown"
import remarkMath from "remark-math"
import type { BookLibrary } from "../books"
import { parseDeck } from "../deck"
import { referenceTopics } from "../proofReference"
import walkthrough from "../docs/walkthrough.md?raw"
import objects from "../docs/objects.md?raw"
import search from "../docs/search.md?raw"
import books from "../docs/books.md?raw"
import topology from "../../books/topology/README.md?raw"
import { MathFormula } from "./MathFormula"
import { ReferenceArticle } from "./ReferenceDoc"

const pages = [
  { id: "walkthrough", title: "Quick walkthrough", markdown: walkthrough },
  { id: "objects", title: "Proof objects", markdown: objects },
  { id: "search", title: "Semantic search", markdown: search },
  { id: "books", title: "Book documentation", markdown: books },
  { id: "point-set-topology", title: "Point-set topology", markdown: topology },
] as const
const mathPlugins = [remarkMath]
const markdownComponents: React.ComponentProps<typeof Markdown>["components"] = {
  a({ href, children }) {
    return <a href={href} target={href?.startsWith("#") ? undefined : "_blank"} rel="noopener noreferrer">{children}</a>
  },
  code({ className, children, node: _node, ...props }) {
    const flags = className?.split(" ") ?? []
    if (flags.includes("language-math")) {
      const latex = String(children).trim()
      return <MathFormula text={latex} latex={latex} wrap={flags.includes("math-display")} />
    }
    return <code {...props} className={className}>{children}</code>
  },
}

export type DocHeading = { id: string; title: string; level: number }

function escapeMarkdown(text: string) {
  return text.replace(/[\\`*_{}\[\]<>#|!$]/g, "\\$&")
}

function bookPage(book: BookLibrary[string], library: BookLibrary) {
  if (book.documentation?.trim()) return book.documentation
  const { manifest } = book
  const deck = parseDeck(book.source, manifest.deck)
  const sections = [...new Set(deck.entries.map((entry) => entry.section))]
  const requirements = manifest.requires.map((id) => Object.hasOwn(library, id) ? library[id].manifest.title : id)
  return `# ${escapeMarkdown(manifest.title)}\n\n${escapeMarkdown(manifest.description)}\n\n## What it covers\n\n${sections.map((section) => "- " + escapeMarkdown(section)).join("\n")}\n\n## How to use this book\n\n${requirements.length ? "Begin with " + requirements.map(escapeMarkdown).join(", ") + ". " : ""}Open the book and work through the propositions in Navigator order. Read each proof guide and consult the earlier definitions and library rules as you go.\n`
}

export default function DocsWorkspace({ page, onPage, library, onOutline }: {
  page: string; onPage: (page: string) => void; library: BookLibrary; onOutline: (headings: DocHeading[]) => void
}) {
  const article = useRef<HTMLElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const topic = referenceTopics.find((doc) => doc.id === page)
  const installed = useMemo(() => Object.values(library).sort((a, b) => a.manifest.title.localeCompare(b.manifest.title)), [library])
  const book = installed.find((item) => page === "book/" + item.id)
  const markdown = useMemo(() => book ? bookPage(book, library) : (pages.find((item) => item.id === page) ?? pages[0]).markdown, [book, library, page])
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    const used = new Set<string>()
    const headings = Array.from(article.current?.querySelectorAll<HTMLElement>("h2, h3") ?? []).map((element, index) => {
      const title = element.textContent?.trim() ?? ""
      const slug = title.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s+/gu, "-")
      const base = "docs-heading-" + (slug || index)
      const id = used.has(base) ? base + "-" + index : base
      element.id = id
      used.add(id)
      return { id, title, level: Number(element.tagName.slice(1)) }
    })
    onOutline(headings)
  }, [page, markdown, onOutline])

  return <div className="docs-workspace">
    <nav className="docs-navigation" aria-label="Documentation pages">
      {pages.map((item) => <button key={item.id} aria-current={page === item.id ? "page" : undefined}
        onClick={() => onPage(item.id)}>{item.title}</button>)}
      <details open={!!topic || undefined}><summary>Language reference</summary>
        {referenceTopics.filter((doc) => ["Steps", "Methods", "Clauses"].includes(doc.group)).map((doc) =>
          <button key={doc.id} aria-current={page === doc.id ? "page" : undefined} onClick={() => onPage(doc.id)}>{doc.title}</button>)}
      </details>
      {!!installed.length && <details open={!!book || undefined}><summary>Installed books</summary>
        {installed.map((item) => <button key={item.id} aria-current={page === "book/" + item.id ? "page" : undefined}
          onClick={() => onPage("book/" + item.id)} title={item.manifest.title}>{item.manifest.title}</button>)}
      </details>}
    </nav>
    <div className="docs-content" ref={scroll}>
      <section ref={article} className="docs-article">
        {topic ? <ReferenceArticle doc={topic} /> : <Markdown skipHtml remarkPlugins={mathPlugins}
          components={markdownComponents}>{markdown}</Markdown>}
      </section>
    </div>
  </div>
}

