import { execFile } from "node:child_process"
import type { Plugin } from "vite"

const repositoryPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/
const catalog = "mateusdcc/prooflab-marketplace"

export function bookMarketplace(): Plugin {
  return {
    name: "prooflab-book-marketplace",
    configureServer(server) {
      server.middlewares.use("/api/books/github", (request, response) => {
        const validHost = /^127\.0\.0\.1:\d+$/.test(request.headers.host ?? "")
        if (!validHost || request.method !== "POST" || request.headers["content-type"] !== "application/json"
          || request.headers.origin !== `http://${request.headers.host}`) {
          response.writeHead(403).end()
          return
        }

        let body = ""
        request.setEncoding("utf8")
        request.on("data", (chunk: string) => {
          if (body.length > 2048) return
          body += chunk.slice(0, 2049 - body.length)
        })
        request.on("end", () => {
          type Parameters = { repository?: unknown; path?: unknown; ref?: unknown }
          let data: Parameters = {}
          try { if (body.length <= 2048) data = JSON.parse(body) ?? {} } catch { /* Return an invalid request below. */ }
          const { repository, path, ref } = data
          if (typeof repository !== "string" || !repositoryPattern.test(repository) || /\/\.{1,2}$/.test(repository)
            || typeof path !== "string" || path.length > 200 || typeof ref !== "string"
            || !((repository === catalog && ref === "main" && path === "catalog.json")
              || (/^[a-f0-9]{40}$/.test(ref) && (path === "book.json" || /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.toml$/.test(path))))) {
            response.writeHead(400).end("Expected a catalog, book manifest, or TOML deck from a pinned GitHub release.")
            return
          }
          const child = execFile("gh", ["api", "--hostname", "github.com", "--method", "GET",
            "-H", "Accept: application/vnd.github.raw+json", `repos/${repository}/contents/${path}?ref=${ref}`], {
            timeout: 20_000,
            maxBuffer: 1_048_576,
            env: { ...process.env, GH_PROMPT_DISABLED: "1" },
          }, (error, stdout) => {
            if (response.writableEnded || response.destroyed) return
            if (error) {
              response.writeHead(502).end(`GitHub couldn’t read ${path} in ${repository}. Check repository access and gh auth status.`)
            } else {
              response.writeHead(200, { "Content-Type": "text/plain;charset=utf-8", "Cache-Control": "no-store" }).end(stdout)
            }
          })
          response.on("close", () => { if (!response.writableEnded) child.kill() })
        })
      })
    },
  }
}
