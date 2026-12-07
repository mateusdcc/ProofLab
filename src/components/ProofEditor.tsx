import { useEffect, useRef } from "react"
import { EditorState } from "@codemirror/state"
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder } from "@codemirror/view"
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands"
import { HighlightStyle, StreamLanguage, indentService, indentUnit, syntaxHighlighting } from "@codemirror/language"
import { autocompletion, type CompletionContext } from "@codemirror/autocomplete"
import { setDiagnostics } from "@codemirror/lint"
import { tags } from "@lezer/highlight"
import type { Diagnostic } from "../deck"
import { inlineCompletion } from "./inlineCompletion"

const words = ["From", "To show", "Therefore", "By", "Use", "Apply", "Exact", "Rewrite", "Unfold", "Introduce", "Witness", "Split", "Take", "Left", "Right"]
const techniques = ["algebraically", "reflexivity", "assumption", "arithmetic", "integer arithmetic", "simplification", "square nonnegativity", "decide"]
const language = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null
    if (stream.match(/^--.*/)) return "comment"
    if (stream.match(/^\[[A-Za-z][\w]*\]/)) return "variableName"
    if (stream.match(/^(?:To show|we have(?: that)?|From|Therefore|By|Use|Apply|Exact|Rewrite|Unfold|Introduce|Witness|Split|Take|apart as|Left|Right)\b/i)) return "keyword"
    if (stream.match(/^(?:algebraically|arithmetically|arithmetic|reflexivity|reflexively|assumption|simplification|square nonnegativity|decide)\b/i)) return "atom"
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
  onInspect: (line: number, column: number) => void
  suggest: (earlier: string, indent: number, following: string) => Promise<string | null>
  onReady: (api: EditorApi | null) => void
}

export default function ProofEditor(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const current = useRef(props)
  current.current = props

  useEffect(() => {
    let dragging = false
    let extending = false
    let releaseFrame = 0
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: current.current.text,
        extensions: [
          EditorView.contentAttributes.of({ "aria-label": "ProofScript editor" }),
          lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), drawSelection(), history(),
          indentUnit.of("  "),
          indentService.of((context, position) => {
            if (context.lineAt(position).from === context.lineAt(position, -1).from) return null
            return /^\s*To show \[[A-Za-z]\w*\]:\s*\S/i.test(context.lineAt(position, -1).text)
              ? context.lineIndent(position, -1) + context.unit : null
          }),
          keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping, language, syntaxHighlighting(highlight),
          placeholder("Write a proof step…"),
          autocompletion({ override: [complete], activateOnTyping: true }),
          inlineCompletion((earlier, indent, following) => current.current.suggest(earlier, indent, following)),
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
        const prefix = context.state.doc.sliceString(0, context.pos)
        const local = [...prefix.matchAll(/To show \[([A-Za-z]\w*)\]:|Introduce ([A-Za-z]\w*)\.|apart as ([A-Za-z]\w*),\s*([A-Za-z]\w*)\./gi)]
          .flatMap((match) => match.slice(1).filter(Boolean))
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
      const column = position - line.from + 1
      current.current.onCursor(line.number, column)
      // A changing goal header moves the lines under the pointer. Keep its position
      // until the selection is collapsed and the mouse/shift gesture has ended.
      if (!dragging && !extending && editor.state.selection.ranges.every((range) => range.empty)) {
        current.current.onInspect(line.number, column)
      }
    }

    function startDrag(event: PointerEvent) {
      if (event.button === 0) dragging = true
    }
    function finishDrag() {
      if (!dragging) return
      window.cancelAnimationFrame(releaseFrame)
      releaseFrame = window.requestAnimationFrame(() => {
        dragging = false
        reportCursor(view)
      })
    }
    function startExtend(event: KeyboardEvent) {
      if (event.shiftKey && /^(Arrow|Home|End|Page)/.test(event.key)) extending = true
    }
    function finishExtend(event: KeyboardEvent) {
      if (event.key !== "Shift" || !extending) return
      extending = false
      reportCursor(view)
    }
    function leaveWindow() {
      dragging = false
      extending = false
    }
    view.dom.addEventListener("pointerdown", startDrag, true)
    view.dom.addEventListener("keydown", startExtend, true)
    window.addEventListener("pointerup", finishDrag)
    window.addEventListener("pointercancel", finishDrag)
    window.addEventListener("keyup", finishExtend)
    window.addEventListener("blur", leaveWindow)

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
      window.cancelAnimationFrame(releaseFrame)
      view.dom.removeEventListener("pointerdown", startDrag, true)
      view.dom.removeEventListener("keydown", startExtend, true)
      window.removeEventListener("pointerup", finishDrag)
      window.removeEventListener("pointercancel", finishDrag)
      window.removeEventListener("keyup", finishExtend)
      window.removeEventListener("blur", leaveWindow)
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
