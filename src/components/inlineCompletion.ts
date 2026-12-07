import { Prec, StateEffect, StateField, type Extension } from "@codemirror/state"
import { completionStatus } from "@codemirror/autocomplete"
import { Decoration, EditorView, ViewPlugin, type ViewUpdate, WidgetType, keymap } from "@codemirror/view"

type Suggest = (earlier: string, indent: number, following: string) => Promise<string | null>
type Suggestion = { at: number; text: string }

const changeSuggestion = StateEffect.define<Suggestion | null>()
const suggestionState = StateField.define<Suggestion | null>({
  create: () => null,
  update(value, transaction) {
    if (transaction.docChanged || transaction.selection) value = null
    for (const effect of transaction.effects) {
      if (effect.is(changeSuggestion)) value = effect.value
    }
    return value
  },
  provide: (field) => EditorView.decorations.from(field, (item) => item
    ? Decoration.set([Decoration.widget({ widget: new GhostText(item.text), side: 1 }).range(item.at)])
    : Decoration.none),
})

class GhostText extends WidgetType {
  constructor(readonly text: string) { super() }

  eq(other: GhostText) { return other.text === this.text }

  toDOM(view: EditorView) {
    const ghost = view.dom.ownerDocument.createElement("span")
    ghost.className = "inline-suggestion"
    ghost.setAttribute("aria-hidden", "true")
    ghost.textContent = this.text
    const hint = view.dom.ownerDocument.createElement("kbd")
    hint.textContent = "Tab"
    ghost.append(hint)
    return ghost
  }
}

export function inlineCompletion(suggest: Suggest): Extension {
  const source = ViewPlugin.fromClass(class {
    private timer: number | undefined
    private revision = 0
    private requested: { earlier: string; indent: number; following: string; result: Promise<string | null> } | null = null

    constructor(readonly view: EditorView) {
      this.schedule()
    }

    update(update: ViewUpdate) {
      if (update.focusChanged || update.docChanged || update.selectionSet) this.schedule()
      if (update.transactions.some((transaction) => transaction.effects.some((effect) => effect.is(changeSuggestion) && effect.value === null))) {
        window.clearTimeout(this.timer)
        this.revision++
      }
    }

    destroy() {
      window.clearTimeout(this.timer)
      this.revision++
    }

    private schedule() {
      window.clearTimeout(this.timer)
      const revision = ++this.revision
      const { state, hasFocus } = this.view
      if (!hasFocus || this.view.composing || state.selection.ranges.length !== 1) return
      const { head, empty } = state.selection.main
      const line = state.doc.lineAt(head)
      if (!empty || head !== line.to || /^\s*--/.test(line.text) || line.text.trimEnd().endsWith(".")) return

      const typed = line.text.replace(/^ */, "")
      const indent = line.text.length - typed.length
      if (indent % 2 || typed.startsWith("\t")) return
      this.timer = window.setTimeout(async () => {
        const earlier = state.doc.sliceString(0, line.from)
        const following = line.to === state.doc.length ? "" : state.doc.sliceString(line.to + 1)
        if (this.requested?.earlier !== earlier || this.requested.indent !== indent || this.requested.following !== following) {
          this.requested = { earlier, indent, following, result: suggest(earlier, indent, following).catch(() => null) }
        }
        const candidate = await this.requested.result
        if (revision !== this.revision || !this.view.hasFocus || this.view.composing || !candidate?.startsWith(typed)) return
        const text = candidate.slice(typed.length)
        if (text) this.view.dispatch({ effects: changeSuggestion.of({ at: head, text }) })
      }, 260)
    }
  })

  return [suggestionState, source, Prec.high(keymap.of([
    {
      key: "Tab",
      run(view) {
        const item = view.state.field(suggestionState)
        if (!item || completionStatus(view.state) === "active" || view.composing) return false
        view.dispatch({
          changes: { from: item.at, insert: item.text },
          selection: { anchor: item.at + item.text.length },
          userEvent: "input.complete",
          scrollIntoView: true,
        })
        return true
      },
    },
    {
      key: "Escape",
      run(view) {
        if (completionStatus(view.state) === "active" || !view.state.field(suggestionState)) return false
        view.dispatch({ effects: changeSuggestion.of(null) })
        return true
      },
    },
  ]))]
}
