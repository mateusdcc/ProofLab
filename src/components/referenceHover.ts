import { activateHover, hoverTooltip, keymap } from "@codemirror/view"
import { referenceTokenAt, type ReferenceDoc } from "../proofReference"

type ResolveReference = (name: string, line: number) => Promise<ReferenceDoc | undefined>

export function referenceHover(resolve: ResolveReference, open: (doc: ReferenceDoc) => void, inspect: (doc: ReferenceDoc | undefined) => void) {
  const tooltip = hoverTooltip(async (view, position, side) => {
    const line = view.state.doc.lineAt(position)
    const token = referenceTokenAt(line.text, position - line.from, side)
    if (!token) return null
    const doc = token.topic ?? await resolve(token.text, line.number)
    if (!doc) return null
    return {
      pos: line.from + token.start,
      end: line.from + token.end,
      above: false,
      create(editor) {
        const document = editor.dom.ownerDocument
        const dom = document.createElement("div")
        dom.className = "reference-hover"
        dom.setAttribute("aria-label", doc.title + " documentation")
        const heading = document.createElement("div")
        heading.className = "reference-hover-heading"
        const name = document.createElement("strong")
        name.textContent = doc.title
        const kind = document.createElement("span")
        kind.textContent = doc.kind
        heading.append(name, kind)
        const summary = document.createElement("p")
        summary.textContent = doc.summary
        dom.append(heading, summary)
        if (doc.signature) {
          const signature = document.createElement("pre")
          signature.textContent = doc.signature
          dom.append(signature)
        }
        if (doc.transitions?.length) {
          const pattern = document.createElement("pre")
          pattern.textContent = doc.transitions[0]
          dom.append(pattern)
        }
        if (doc.examples[0]) {
          const example = document.createElement("pre")
          example.textContent = doc.examples[0].code
          dom.append(example)
        }
        const link = document.createElement("button")
        link.type = "button"
        link.textContent = "Open documentation"
        link.addEventListener("click", () => open(doc))
        dom.append(link)
        inspect(doc)
        return { dom, destroy: () => inspect(undefined) }
      },
    }
  }, { hoverTime: 290, hideOnChange: "touch" })

  return [tooltip, keymap.of([{
    key: "F1",
    run(view) {
      const { head } = view.state.selection.main
      const line = view.state.doc.lineAt(head)
      const side = referenceTokenAt(line.text, head - line.from, 1) ? 1 : -1
      activateHover(view, head, side, { tooltip, until: (transaction) => transaction.docChanged || !!transaction.selection })
      return true
    },
  }])]
}
