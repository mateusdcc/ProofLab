import { useEffect, useLayoutEffect, useRef } from "react"
import { EditorState } from "@codemirror/state"
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers, placeholder } from "@codemirror/view"
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands"
import { HighlightStyle, StreamLanguage, indentService, indentUnit, syntaxHighlighting } from "@codemirror/language"
import { autocompletion, type CompletionContext } from "@codemirror/autocomplete"
import { setDiagnostics } from "@codemirror/lint"
import { tags } from "@lezer/highlight"
import type { ArgumentSuggestions, Diagnostic } from "../deck"
import type { MathNotation } from "../leanNotation"
import { keywordOptions, keywordPattern, methodOptions, methodPattern, type ReferenceDoc } from "../proofReference"
import { referenceHover } from "./referenceHover"
import { inlineGoalAnnotations, setInlineGoalAnnotations } from "./inlineGoals"
import { proofCaseHeader } from "../proofState"
import { expandUnicodeOnSpace, unicodeCompletion } from "./proofUnicode"

const language = StreamLanguage.define({
  token(stream) {
    if (stream.eatSpace()) return null
    if (stream.match(/^--.*/)) return "comment"
    if (stream.match(/^\[[A-Za-z][\w]*\]/)) return "variableName"
    if (stream.match(keywordPattern)) return "keyword"
    if (stream.match(methodPattern)) return "atom"
    if (stream.match(/^\d+(?:\/\d+)?|^½/)) return "number"
    if (stream.match(/^[\p{L}_][\p{L}\p{N}_]*/u)) return null
    if (stream.match(/^[=+*/%^<>∧∨¬∃∀∈∣≠↔→≤≥−-]+/)) return "operator"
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

export type EditorApi = { jump: (line: number) => void; insert: (text: string) => void; measure: () => void }

type Props = {
  text: string
  initialCursor: { line: number; column: number }
  references: string[]
  diagnostics: Diagnostic[]
  inlineGoals?: ReadonlyMap<number, string[]>
  notation: MathNotation
  completeTerm: (before: string, line: number) => Promise<ArgumentSuggestions | null>
  onEdit: (text: string) => void
  onCursor: (line: number, column: number) => void
  onInspect: (line: number, column: number) => void
  resolveReference: (name: string, line: number) => Promise<ReferenceDoc | undefined>
  openDoc: (doc: ReferenceDoc) => void
  onHoverType: (doc: ReferenceDoc | undefined) => void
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
            const previous = context.lineAt(position, -1).text
            return (/^\s*To show \[[A-Za-z]\w*\]:\s*\S/i.test(previous) || proofCaseHeader.test(previous))
              ? context.lineIndent(position, -1) + context.unit : null
          }),
          keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
          EditorView.lineWrapping, language, syntaxHighlighting(highlight),
          placeholder("Write a proof step…"),
          expandUnicodeOnSpace,
          autocompletion({ override: [complete], activateOnTyping: true }),
          referenceHover((name, line) => current.current.resolveReference(name, line), (doc) => current.current.openDoc(doc), (doc) => current.current.onHoverType(doc)),
          inlineGoalAnnotations,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) current.current.onEdit(update.state.doc.toString())
            if (update.selectionSet || update.docChanged) reportCursor(update.view)
          }),
        ],
      }),
    })
    viewRef.current = view
    setInlineGoalAnnotations(view, current.current.inlineGoals, current.current.notation)

    async function complete(context: CompletionContext) {
      const line = context.state.doc.lineAt(context.pos)
      const text = line.text.slice(0, context.pos - line.from)
      if (text.trimStart().startsWith("--")) return null
      const unicode = unicodeCompletion(context)
      if (unicode) return unicode.options.length ? unicode : null
      const contextual = /^(?:case\s|cases on\s|from\s|take\s|use\s|exact\s|apply\s|rewrite\s|unfold\s|chain\s|witness\s|define\s|change goal to\s|to show .+:|induct on\s)/i.test(text.trimStart())
        || /^(?:split|introduce|left|right|witness|by\s|therefore,)/i.test(text.trimStart())
        || /,\s*by\s/i.test(text)
        || (context.explicit && !text.trim())
      if (contextual) {
        const result = await current.current.completeTerm(text, line.number).catch(() => null)
        if (context.aborted) return null
        if (result?.items.length) return {
          from: line.from + result.from, filter: false,
          options: result.items.map((item) => ({
            label: item.label, detail: item.detail, apply: item.insert,
            type: item.declaration ? "function" : item.label.startsWith("[") ? "variable" : "keyword",
            info: item.declaration?.summary ?? undefined,
          })),
        }
        if (/^\s*(?:case\s|use lean\s)/i.test(text)) return null
      }
      const reference = context.matchBefore(/\[[A-Za-z0-9_]*$/)
      if (reference && !contextual) {
        return { from: reference.from, options: current.current.references.map((name) => ({ label: `[${name}]`, type: "variable" })) }
      }
      const method = text.match(/(?:^\s*By\s+|,\s*by\s+|^\s*Therefore,\s*)([A-Za-z ]*)$/i)
      const step = text.match(/^\s*([A-Za-z]+(?: +[A-Za-z]+)*[ ]*)?$/)
      if (!method && !step) return null
      const typed = method?.[1] ?? step?.[1] ?? ""
      if (!typed && !context.explicit) return null
      const docs = method ? methodOptions : keywordOptions
      const options = docs.flatMap((doc) => (method ? doc.tokens : [doc.title]).map((label) => ({
        label, type: "keyword", detail: label === doc.title ? undefined : doc.title,
      })))
      return { from: context.pos - typed.length, options }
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

    function jump(line: number, focus = true, column?: number) {
      const location = view.state.doc.line(Math.max(1, Math.min(line, view.state.doc.lines)))
      const offset = column === undefined ? location.text.match(/^ */)?.[0].length ?? 0 : Math.min(column - 1, location.length)
      view.dispatch({ selection: { anchor: location.from + offset }, scrollIntoView: true })
      if (focus) view.focus()
      reportCursor(view)
    }
    jump(current.current.initialCursor.line, false, current.current.initialCursor.column)
    current.current.onReady({
      jump,
      insert: (text) => {
        const { from, to } = view.state.selection.main
        view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, scrollIntoView: true })
        view.focus()
      },
      measure: () => view.requestMeasure(),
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

  useLayoutEffect(() => {
    const view = viewRef.current
    if (view) setInlineGoalAnnotations(view, props.inlineGoals, props.notation)
  }, [props.inlineGoals, props.notation])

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
