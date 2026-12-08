import { useEffect, useRef } from "react"

import { addMathTitles, explainMath, type MathNotation } from "../leanNotation"

export function MathFormula({ text, latex, notation, leanSource, display = false, wrap = false }: {
  text: string; latex?: string; notation?: MathNotation; leanSource?: string; display?: boolean; wrap?: boolean
}) {
  const host = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const element = host.current
    if (!element || !text) return
    let revision = 0
    let measured = ""
    const { tex, labels } = explainMath(text, notation, latex, leanSource)
    const formula = (display ? "\\displaystyle " : "") + tex
    const render = () => {
      const width = element.clientWidth
      const em = parseFloat(getComputedStyle(element).fontSize)
      if (wrap && (!width || !em)) return
      const measurement = wrap ? width + ":" + em : "inline"
      if (measured === measurement) return
      measured = measurement
      const ticket = ++revision
      void import("../mathjax").then(({ renderMath }) =>
        ticket === revision ? renderMath(formula, wrap ? { width, em } : undefined) : undefined
      ).then((node) => {
        if (!node || ticket !== revision || node.querySelector('[data-mml-node="merror"]')) return
        node.setAttribute("aria-hidden", "true")
        addMathTitles(node, labels)
        element.replaceChildren(node)
        if (wrap && element.scrollWidth > width + 2) element.textContent = text
      }).catch(() => { /* The plain-text expression remains available. */ })
    }
    render()
    const observer = wrap ? new ResizeObserver(render) : undefined
    observer?.observe(element)
    return () => { revision++; observer?.disconnect() }
  }, [display, latex, notation, leanSource, text, wrap])

  return <span className={wrap ? "math-formula math-formula-wrap" : "math-formula"} role="math" aria-label={text}>
    <span key={(wrap ? "wrap:" : "") + (latex ?? text)} ref={host} aria-hidden="true">{text}</span>
  </span>
}
