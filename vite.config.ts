import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import type { ServerResponse } from "node:http"
import { fileURLToPath } from "node:url"
import { defineConfig, type Plugin } from "vite"
import react from "@vitejs/plugin-react"

function createChecker(executable: string, mode = "--serve") {
  let child: ReturnType<typeof spawn> | undefined
  const pending: ServerResponse[] = []

  function submit(request: Buffer, response: ServerResponse) {
    if (!child) {
      const process = spawn(executable, [mode], { stdio: ["pipe", "pipe", "ignore"] })
      child = process
      const fail = () => {
        if (child !== process) return
        child = undefined
        process.kill()
        for (const waiting of pending.splice(0)) {
          if (!waiting.destroyed) waiting.writeHead(503).end("The local checker stopped. Run npm run dev to rebuild it.")
        }
      }
      createInterface({ input: process.stdout }).on("line", (line) => {
        if (child !== process) return
        const waiting = pending.shift()
        if (!waiting || waiting.destroyed) return
        if (mode === "--serve" && line === "null") waiting.writeHead(400).end("Invalid proof request.")
        else waiting.writeHead(200, { "Content-Type": "application/json" }).end(line)
      })
      process.stdin.on("error", fail)
      process.once("error", fail)
      process.once("close", fail)
    }
    pending.push(response)
    child.stdin?.write(request.toString("utf8") + "\n")
  }

  return { submit, close: () => { child?.stdin?.end() } }
}

function localKernel(): Plugin {
  const executable = fileURLToPath(new URL(`./target/debug/prooflab-check${process.platform === "win32" ? ".exe" : ""}`, import.meta.url))
  return {
    name: "prooflab-local-kernel",
    configureServer(server) {
      const goals = createChecker(executable)
      const full = createChecker(executable)
      const argumentsServer = createChecker(executable, "--serve-arguments")
      server.httpServer?.once("close", () => { goals.close(); full.close(); argumentsServer.close() })
      server.middlewares.use("/api", (request, response, next) => {
        const route = request.url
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
          const body = Buffer.concat(parts)
          if (route !== "/inline") {
            try {
              const request = JSON.parse(body.toString("utf8"))
              const checker = route === "/arguments" ? argumentsServer : request.live_goals ? goals : full
              checker.submit(Buffer.from(JSON.stringify(request)), response)
            } catch {
              response.writeHead(400).end("Invalid proof request.")
            }
            return
          }
          const child = spawn(executable, ["--inline"], { stdio: ["pipe", "pipe", "ignore"] })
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
          child.stdin.end(body)
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), localKernel()],
  // NewCM glyph modules register with the same MathJax instance as the renderer.
  optimizeDeps: { exclude: ["@mathjax/src", "@mathjax/mathjax-newcm-font"] },
  server: { port: 1420, strictPort: true },
  clearScreen: false,
})
