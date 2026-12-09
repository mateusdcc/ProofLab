import { mathjax } from "@mathjax/src/js/mathjax.js"
import { browserAdaptor } from "@mathjax/src/js/adaptors/browserAdaptor.js"
import { RegisterHTMLHandler } from "@mathjax/src/js/handlers/html.js"
import { TeX } from "@mathjax/src/js/input/tex.js"
import { SVG } from "@mathjax/src/js/output/svg.js"
import { Configuration } from "@mathjax/src/js/input/tex/Configuration.js"
import { CommandMap } from "@mathjax/src/js/input/tex/TokenMap.js"
import NodeUtil from "@mathjax/src/js/input/tex/NodeUtil.js"
import "@mathjax/src/js/input/tex/ams/AmsConfiguration.js"

const fontDirectory = "../node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic"
const fonts = import.meta.glob("../node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic/*.js")
mathjax.asyncLoad = (name: string) => {
  const load = fonts[`${fontDirectory}/${name.split("/").at(-1)}`]
  return load ? load() : Promise.reject(new Error("Unknown MathJax font range"))
}
RegisterHTMLHandler(browserAdaptor())
new CommandMap("prooflab-symbols", {
  prooflabsymbol(parser, name) {
    const command = String(name)
    const index = parser.GetArgument(command)
    const parsed = parser.ParseArg(command)
    const node = NodeUtil.isInferred(parsed) ? parser.create("node", "mrow") : parsed
    if (node !== parsed) {
      NodeUtil.copyChildren(parsed, node)
      NodeUtil.copyAttributes(parsed, node)
    }
    if (/^\d{1,5}$/.test(index)) NodeUtil.setAttribute(node, "data-prooflab-symbol", index)
    parser.Push(node)
  },
})
Configuration.create("prooflab-symbols", { handler: { macro: ["prooflab-symbols"] } })
function mathDocument(wrap: boolean) {
  return mathjax.document(document, {
    InputJax: new TeX({ packages: ["base", "ams", "prooflab-symbols"] }),
    OutputJax: new SVG({
      fontCache: "local", displayAlign: "left", displayOverflow: wrap ? "linebreak" : "overflow",
      linebreaks: { inline: false },
    }),
  })
}
const equations = mathDocument(false)
let wrappingEquations: ReturnType<typeof mathDocument> | undefined

let pending: Promise<void> = Promise.resolve()
let renderID = 0

export function renderMath(tex: string, signal: AbortSignal, layout?: { width: number; em: number }) {
  const render = pending.then(() => {
    if (signal.aborted) return
    const document = layout ? (wrappingEquations ??= mathDocument(true)) : equations
    // Glyph IDs must be unique across the wrapping and inline SVG documents.
    document.outputJax.options.localID = `prooflab-${++renderID}`
    if (!layout) return document.convertPromise(tex, { display: false })
    return document.convertPromise(tex, {
      display: true, containerWidth: layout.width, em: layout.em, ex: layout.em / 2,
    })
  })
  pending = render.then(() => {}, () => {})
  return render as Promise<HTMLElement | undefined>
}
