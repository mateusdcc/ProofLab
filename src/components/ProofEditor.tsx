import { useEffect, useRef } from "react"
import { Compartment, EditorState } from "@codemirror/state"
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder } from "@codemirror/view"
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands"
import { HighlightStyle, StreamLanguage, indentUnit, syntaxHighlighting } from "@codemirror/language"
import { autocompletion, type CompletionContext } from "@codemirror/autocomplete"
import { setDiagnostics } from "@codemirror/lint"
import { tags } from "@lezer/highlight"
import type { Diagnostic } from "../deck"

const words = ["From", "To show", "Therefore", "By", "Use", "Apply", "Exact", "Rewrite", "Unfold", "Introduce", "Witness", "Split"]
const techniques = ["algebraically", "reflexivity", "assumption", "arithmetic", "integer arithmetic", "simplification", "decide"]
const language = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null
    if (stream.match(/^--.*/)) return "comment"
    if (stream.match(/^\[[A-Za-z][\w]*\]/)) return "variableName"
    if (stream.match(/^(?:To show|we have(?: that)?|From|Therefore|By|Use|Apply|Exact|Rewrite|Unfold|Introduce|Witness|Split)\b/i)) return "keyword"
    if (stream.match(/^(?:algebraically|arithmetically|arithmetic|reflexivity|reflexively|assumption|simplification|decide)\b/i)) return "atom"
    if (stream.match(/^\d+(?:\/\d+)?|^½/)) return "number"
    if (stream.match(/^[\p{L}_][\p{L}\p{N}_]*/u)) return null
    if (stream.match(/^[=+*/<>∧∨¬∃∀∈↔→≤≥−-]+/)) return "operator"
    stream.next()
    return null
  },
})

const highlight = HighlightStyle.define([
  { tag: tags.comment, class: "syntax-comment" },
  { tag: tags.variableName, class: "syntax-reference" },
  { tag: tags.keyword, class: "syntax-keyword" },
  { tag: tags.atom, class: "syntax-method" },
  { tag: tags.number, class: "syntax-number" },
  { tag: tags.operator, class: "syntax-operator" },
])

export type EditorApi = { jump: (line: number) => void; insert: (text: string) => void; focus: () => void }

type Props = {
  text: string
  initialLine: number
  references: string[]
  diagnostics: Diagnostic[]
  onEdit: (text: string) => void
  onCursor: (line: number, column: number) => void
  onReady: (api: EditorApi | null) => void
}

export default function ProofEditor(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const current = useRef(props)
  current.current = props
  const autocompleteConfig = useRef(new Compartment())

  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: current.current.text,
        extensions: [
          EditorView.contentAttributes.of({ "aria-label": "ProofScript editor" }),
          lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), drawSelection(), history(),
          indentUnit.of("  "), keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping, language, syntaxHighlighting(highlight),
          placeholder("Write a proof step…"),
          autocompleteConfig.current.of(autocompletion({ override: [complete], activateOnTyping: true })),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) current.current.onEdit(update.state.doc.toString())
            if (update.selectionSet || update.docChanged) reportCursor(update.view)
          }),
        ],
      }),
    })
    viewRef.current = view

    function complete(context: CompletionContext) {
      const reference = context.matchBefore(/\[[A-Za-z0-9_]*$/)
      if (reference) {
        const local = [...context.state.doc.sliceString(0, context.pos).matchAll(/To show \[([A-Za-z]\w*)\]:/gi)].map((match) => match[1])
        return { from: reference.from, options: [...new Set([...current.current.references, ...local])].map((name) => ({ label: `[${name}]`, type: "variable" })) }
      }
      const word = context.matchBefore(/[A-Za-z]+$/)
      const prefix = context.state.doc.lineAt(context.pos).text.slice(0, (word?.from ?? context.pos) - context.state.doc.lineAt(context.pos).from)
      if (!word && !context.explicit) return null
      const options = prefix.trim() ? techniques : words
      return { from: word?.from ?? context.pos, options: options.map((label) => ({ label, type: "keyword" })) }
    }

    function reportCursor(editor: EditorView) {
      const position = editor.state.selection.main.head
      const line = editor.state.doc.lineAt(position)
      current.current.onCursor(line.number, position - line.from + 1)
    }

    function jump(line: number, focus = true) {
      const location = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)))
      view.dispatch({ selection: { anchor: location.from + (location.text.match(/^ */)?.[0].length ?? 0) }, scrollIntoView: true })
      if (focus) view.focus()
      reportCursor(view)
    }
    jump(current.current.initialLine, false)
    current.current.onReady({
      jump,
      insert: (text) => {
        const { from, to } = view.state.selection.main
        view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true })
        view.focus()
      },
      focus: () => view.focus(),
    })
    return () => {
      current.current.onReady(null)
      viewRef.current = null
      view.destroy()
    }
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    view.dispatch(setDiagnostics(view.state, props.diagnostics.filter(({ severity }) => severity !== "info").map((item) => {
      const line = view.state.doc.line(Math.max(1, Math.min(item.line, view.state.doc.lines)))
      const start = line.from + (line.text.match(/^ */)?.[0].length ?? 0)
      return { from: start, to: line.to, severity: item.severity, message: item.message, source: item.source }
    })))
  }, [props.diagnostics])

  return <div className="proof-editor" ref={host} />
}
