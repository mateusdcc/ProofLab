import { StateEffect, StateField } from "@codemirror/state"
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from "@codemirror/view"
import { addMathTitles, explainMath, type MathNotation } from "../leanNotation"

const pendingRenders = new WeakMap<HTMLElement, AbortController>()

class GoalAnnotation extends WidgetType {
  constructor(readonly targets: string[], readonly math?: ReturnType<typeof explainMath>) { super() }

  eq(other: GoalAnnotation) {
    return this.math?.tex === other.math?.tex && this.targets.length === other.targets.length
      && this.targets.every((target, i) => target === other.targets[i])
  }

  toDOM() {
    const anchor = document.createElement("span")
    anchor.className = "cm-goal-anchor"
    const note = document.createElement("span")
    note.className = "cm-inline-goal"
    note.hidden = true
    note.title = "Before this step\n" + this.targets.map((target) => "⊢ " + target).join("\n\n")
    note.setAttribute("aria-label", note.title)
    note.setAttribute("role", "note")

    const formula = document.createElement("span")
    formula.className = "cm-inline-goal-formula"
    formula.textContent = "⊢ " + this.targets[0].replace(/\s+/g, " ")
    formula.setAttribute("aria-hidden", "true")
    note.append(formula)
    if (this.targets.length > 1) {
      const count = document.createElement("span")
      count.textContent = "+" + (this.targets.length - 1)
      count.setAttribute("aria-hidden", "true")
      note.append(count)
    }
    anchor.append(note)

    const { math } = this
    if (math) {
      const controller = new AbortController()
      const { signal } = controller
      pendingRenders.set(anchor, controller)
      void import("../mathjax").then(({ renderMath }) =>
        signal.aborted ? undefined : renderMath(math.tex, signal)
      ).then((rendered) => {
        if (!rendered || signal.aborted || !anchor.isConnected || rendered.querySelector('[data-mml-node="merror"]')) return
        addMathTitles(rendered, math.labels)
        formula.replaceChildren(rendered)
      }).catch(() => { /* The plain text remains available. */ }).finally(() => pendingRenders.delete(anchor))
    }
    return anchor
  }

  destroy(anchor: HTMLElement) {
    pendingRenders.get(anchor)?.abort()
    pendingRenders.delete(anchor)
  }
}

const replaceGoals = StateEffect.define<DecorationSet>()
const goals = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(current, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(replaceGoals)) return effect.value
    }
    if (!transaction.docChanged) return current
    let firstChange = transaction.startState.doc.length
    transaction.changes.iterChangedRanges((from) => { firstChange = Math.min(firstChange, from) })
    const firstChangedLine = transaction.startState.doc.lineAt(firstChange).from
    return current.update({ filter: (from) => from < firstChangedLine })
  },
  provide: (field) => EditorView.decorations.from(field),
})

function fitAnnotations(view: EditorView) {
  view.requestMeasure({
    key: fitAnnotations,
    read(editor) {
      const right = editor.contentDOM.getBoundingClientRect().right
      return Array.from(editor.contentDOM.querySelectorAll<HTMLElement>(".cm-goal-anchor"), (anchor) => ({
        note: anchor.firstElementChild as HTMLElement,
        space: Math.floor(right - anchor.getBoundingClientRect().right - 32),
      }))
    },
    write(annotations) {
      for (const { note, space } of annotations) {
        note.hidden = space < 48
        if (!note.hidden) note.style.setProperty("--inline-goal-space", space + "px")
      }
    },
  })
}

const fitInViewport = ViewPlugin.define((view) => {
  fitAnnotations(view)
  return {
    update(update) {
      if (update.geometryChanged || update.viewportChanged || update.docChanged || update.transactions.some((transaction) =>
        transaction.effects.some((effect) => effect.is(replaceGoals)))) fitAnnotations(update.view)
    },
  }
})

export const inlineGoalAnnotations = [goals, fitInViewport]

export function setInlineGoalAnnotations(view: EditorView, targets: ReadonlyMap<number, string[]> | undefined, notation: MathNotation) {
  const annotations = Array.from(targets ?? [], ([line, goal]) => {
    // Keep unusually long goals as text so their previews don’t delay the inspector.
    const math = goal[0].length <= 240 ? explainMath("⊢ " + goal[0], notation) : undefined
    const widget = new GoalAnnotation(goal, math)
    return Decoration.widget({ widget, side: 1 }).range(view.state.doc.line(line).to)
  })
  view.dispatch({ effects: replaceGoals.of(Decoration.set(annotations, true)) })
}
