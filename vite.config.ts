import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"
import { bookMarketplace } from "./tools/book-marketplace"

function localKernel(): Plugin {
  const executable = fileURLToPath(new URL(`./target/debug/prooflab-check${process.platform === "win32" ? ".exe" : ""}`, import.meta.url))
  return {
    name: "prooflab-local-kernel",
    configureServer(server) {
      server.middlewares.use("/api", (request, response, next) => {
        const args = request.url === "/inline" ? ["--inline"] : request.url === "/arguments" ? ["--arguments"] : []
        if (request.url !== "/check" && request.url !== "/inline" && request.url !== "/arguments") return next()
        const local = /^127\.0\.0\.1:\d+$/.test(request.headers.host ?? "")
        if (!local || request.method !== "POST" || request.headers["content-type"] !== "application/json"
          || request.headers.origin !== `http://${request.headers.host}`) {
          response.writeHead(403).end()
          return
        }
        const parts: Buffer[] = []
        let size = 0
        request.on("data", (part: Buffer) => {
          size += part.length
          if (size <= 2_000_000) parts.push(part)
        })
        request.on("end", () => {
          if (size > 2_000_000) {
            response.writeHead(413).end("This proof request is too large.")
            return
          }
          const child = spawn(executable, args, { stdio: ["pipe", "pipe", "ignore"] })
          const output: Buffer[] = []
          child.stdout.on("data", (part: Buffer) => output.push(part))
          child.stdin.on("error", () => {})
          child.on("error", () => {
            if (!response.writableEnded) response.writeHead(503).end("Build the local kernel with npm run dev.")
          })
          child.on("close", (code) => {
            if (response.writableEnded) return
            if (code === 0) response.writeHead(200, { "Content-Type": "application/json" }).end(Buffer.concat(output))
            else response.writeHead(500).end("The local kernel could not check this proof.")
          })
          response.on("close", () => {
            if (!response.writableEnded) child.kill()
          })
          child.stdin.end(Buffer.concat(parts))
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), localKernel(), bookMarketplace()],
  // NewCM glyph modules register with the same MathJax instance as the renderer.
  optimizeDeps: { exclude: ["@mathjax/src", "@mathjax/mathjax-newcm-font"] },
  server: { port: 1420, strictPort: true },
  clearScreen: false,
})
