import { useEffect, useRef } from "react"

const symbols: Record<string, string> = {
  "∣": "\\mid", "∤": "\\nmid", "∃": "\\exists", "∀": "\\forall",
  "∧": "\\land", "∨": "\\lor", "¬": "\\neg", "↔": "\\leftrightarrow", "→": "\\to",
  "⇒": "\\Rightarrow", "⟹": "\\Longrightarrow", "⊢": "\\vdash", "=>": "\\mapsto",
  "≤": "\\le", "≥": "\\ge", "≠": "\\ne", "∈": "\\in", "∉": "\\notin",
  "∪": "\\cup", "∩": "\\cap", "⊆": "\\subseteq", "⊂": "\\subset",
  "∅": "\\varnothing", "×": "\\times", "÷": "\\div", "*": "\\cdot", "−": "-",
  "ℕ": "\\mathbb{N}", "ℤ": "\\mathbb{Z}", "ℚ": "\\mathbb{Q}", "ℝ": "\\mathbb{R}",
  "Nat": "\\mathbb{N}", "Int": "\\mathbb{Z}", "Rat": "\\mathbb{Q}",
  "True": "\\top", "False": "\\bot", "½": "\\frac{1}{2}",
}

function approximateTeX(text: string) {
  return text.replace(/=>|\^\s*\d+|\b\d+\s*\/\s*\d+\b|[\p{L}][\p{L}\p{N}_']*(?:\.[\p{L}][\p{L}\p{N}_']*)*|[^\p{L}]/gu, (token) => {
    if (Object.hasOwn(symbols, token)) return `${symbols[token]} `
    if (token.startsWith("^") && token.length > 1) return "^{" + token.slice(1).trim() + "}"
    if (/^\d/.test(token) && token.includes("/")) {
      const [numerator, denominator] = token.split("/").map((part) => part.trim())
      return `\\frac{${numerator}}{${denominator}}`
    }
    if (/^[A-Za-z][A-Za-z0-9_']*(?:\.[A-Za-z][A-Za-z0-9_']*)+$|^[A-Za-z][A-Za-z0-9_]+$/.test(token)) {
      const identifier = token.replaceAll("_", "\\_")
      return `\\operatorname{${identifier.replace(/^prooflab\\\\_/, "")}}`
    }
    if ("#%&_{}$\\".includes(token)) return `\\${token}`
    return token
  })
}

export function MathFormula({ text, latex, display = false }: { text: string; latex?: string; display?: boolean }) {
  const host = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const element = host.current
    if (!element || !text) return
    let disposed = false
    const formula = (display ? "\\displaystyle " : "") + (latex ?? approximateTeX(text))
    void import("../mathjax").then(({ renderMath }) => renderMath(formula)).then((node) => {
      if (disposed || node.querySelector('[data-mml-node="merror"]')) return
      node.setAttribute("aria-hidden", "true")
      element.replaceChildren(node)
    }).catch(() => { /* The plain-text expression remains available. */ })
    return () => { disposed = true }
  }, [display, latex, text])

  return <span className="math-formula" role="math" aria-label={text}>
    <span key={latex ?? text} ref={host} aria-hidden="true">{text}</span>
  </span>
}
