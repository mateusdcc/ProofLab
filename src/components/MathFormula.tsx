import { useEffect, useRef } from "react"

import { addMathTitles, explainMath, type MathNotation } from "../leanNotation"

function addSymbolHitAreas(node: HTMLElement) {
  const boxes = Array.from(node.querySelectorAll<SVGGraphicsElement>("[data-prooflab-label]"),
    (symbol) => ({ symbol, box: symbol.getBBox() }))
  for (const { symbol, box } of boxes) {
    if (!box.width || !box.height) continue
    const hit = document.createElementNS("http://www.w3.org/2000/svg", "rect")
    hit.setAttribute("x", String(box.x))
    hit.setAttribute("y", String(box.y))
    hit.setAttribute("width", String(box.width))
    hit.setAttribute("height", String(box.height))
    hit.setAttribute("fill", "transparent")
    symbol.prepend(hit)
  }
}

export function MathFormula({ text, latex, notation, leanSource, display = false, wrap = false, bindings, onInspect }: {
  text: string; latex?: string; notation?: MathNotation; leanSource?: string; display?: boolean; wrap?: boolean
  bindings?: ReadonlySet<string>; onInspect?: (label: string | undefined) => void
}) {
  const host = useRef<HTMLSpanElement>(null)
  const interactive = Boolean(onInspect)
  useEffect(() => {
    const element = host.current
    if (!element || !text) return
    let pending: AbortController | undefined
    let measured = ""
    const { tex, labels } = explainMath(text, notation, latex, leanSource, bindings)
    const formula = (display ? "\\displaystyle " : "") + tex
    const render = () => {
      const width = wrap ? element.clientWidth : 0
      const em = wrap ? parseFloat(getComputedStyle(element).fontSize) : 0
      if (wrap && (!width || !em)) return
      const measurement = wrap ? width + ":" + em : "inline"
      if (measured === measurement) return
      measured = measurement
      pending?.abort()
      const controller = new AbortController()
      pending = controller
      const { signal } = controller
      void import("../mathjax").then(({ renderMath }) =>
        signal.aborted ? undefined : renderMath(formula, signal, wrap ? { width, em } : undefined)
      ).then((node) => {
        if (!node || signal.aborted || node.querySelector('[data-mml-node="merror"]')) return
        node.setAttribute("aria-hidden", "true")
        addMathTitles(node, labels)
        element.replaceChildren(node)
        if (wrap && element.scrollWidth > width + 2) element.textContent = text
        else if (interactive) addSymbolHitAreas(node)
      }).catch(() => { /* The plain-text expression remains available. */ })
    }
    render()
    const observer = wrap ? new ResizeObserver(render) : undefined
    observer?.observe(element)
    return () => { pending?.abort(); observer?.disconnect() }
  }, [display, latex, notation, leanSource, text, wrap, bindings, interactive])

  return <span className={wrap ? "math-formula math-formula-wrap" : "math-formula"} role="math" aria-label={text}
    onPointerOver={onInspect && ((event) => {
      const token = event.target instanceof Element ? event.target.closest<SVGElement>("[data-prooflab-label]") : null
      onInspect(token?.dataset.prooflabLabel)
    })}
    onPointerLeave={onInspect && (() => onInspect(undefined))}>
    <span key={(wrap ? "wrap:" : "") + (latex ?? text)} ref={host} aria-hidden="true">{text}</span>
  </span>
}
