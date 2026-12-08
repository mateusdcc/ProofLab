import type { CompletionContext } from "@codemirror/autocomplete"
import { EditorView } from "@codemirror/view"
import symbols from "../../kernel/src/unicode-input.json"

const abbreviation = /\\[A-Za-z0-9_]*$/
const commands = symbols.flatMap(({ symbol, label, aliases }) =>
  aliases.map((alias) => ({ label: "\\" + alias, displayLabel: "\\" + alias + "  " + symbol, detail: label, apply: symbol, type: "keyword" })))
const byName = new Map(commands.map((command) => [command.label, command.apply]))

export function unicodeCompletion(context: CompletionContext) {
  const word = context.matchBefore(abbreviation)
  if (!word) return null
  const prefix = word.text.toLowerCase()
  const options = commands.filter((command) => command.label.startsWith(prefix))
    .sort((a, b) => Number(b.label === prefix) - Number(a.label === prefix))
  return { from: word.from, options, filter: false }
}

export const expandUnicodeOnSpace = EditorView.inputHandler.of((view, from, to, text) => {
  if (text !== " " || from !== to || view.state.selection.ranges.length !== 1) return false
  const line = view.state.doc.lineAt(from)
  if (line.text.trimStart().startsWith("--")) return false
  const name = view.state.sliceDoc(line.from, from).match(abbreviation)?.[0]
  if (!name) return false
  const symbol = byName.get(name.toLowerCase())
  if (!symbol) return false
  const start = from - name.length
  view.dispatch({
    changes: { from: start, to, insert: symbol + " " },
    selection: { anchor: start + symbol.length + 1 },
    userEvent: "input.type",
  })
  return true
})
