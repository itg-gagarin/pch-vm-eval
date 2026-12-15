import { defineConfig, type Plugin, type ViteDevServer } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";
import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import path from "node:path";

/**
 * Local stand-in for Vercel Functions, so `npm run dev` serves both the screens and api/.
 * A request to /api/<name> runs the matching export (GET, POST, ...) of api/<name>.ts,
 * using the same Web Request -> Response shape Vercel uses. Files starting with "_" are
 * helpers, not endpoints, as on Vercel. Only used in development; Vercel builds api/ itself.
 */
function vercelApiDev(): Plugin {
  return {
    name: "vercel-api-dev",
    configureServer(server: ViteDevServer) {
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const url = new URL(req.url ?? "/", "http://localhost");
        // Endpoint addresses never have a file extension. Addresses that do (for example
        // /api/_lib/permissions.ts, which the screens import) are source files: let Vite serve them.
        if (!url.pathname.startsWith("/api/") || /\.[a-z0-9]+$/i.test(url.pathname)) return next();

        const name = url.pathname.slice("/api/".length).replace(/\/$/, "");
        const file = path.join(server.config.root, "api", `${name}.ts`);
        if (!/^[a-z0-9][a-z0-9/_-]*$/i.test(name) || name.split("/").some((p) => p.startsWith("_")) || !existsSync(file)) {
          res.statusCode = 404;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: `No API endpoint at ${url.pathname}` }));
          return;
        }

        try {
          const mod = (await server.ssrLoadModule(file)) as Record<string, unknown>;
          const method = (req.method ?? "GET").toUpperCase();
          const handler = mod[method];
          if (typeof handler !== "function") {
            res.statusCode = 405;
            res.setHeader("content-type", "application/json");
            res.end(JSON.stringify({ error: `${method} is not allowed on ${url.pathname}` }));
            return;
          }

          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk as Buffer);
          const headers = new Headers();
          for (const [k, v] of Object.entries(req.headers)) {
            if (typeof v === "string") headers.set(k, v);
            else if (Array.isArray(v)) headers.set(k, v.join(", "));
          }
          const request = new Request(url, {
            method,
            headers,
            body: chunks.length && method !== "GET" && method !== "HEAD" ? Buffer.concat(chunks) : undefined,
          });

          const response = (await handler(request)) as Response;
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          res.end(Buffer.from(await response.arrayBuffer()));
        } catch (err) {
          server.config.logger.error(`[api] ${url.pathname}: ${(err as Error).stack ?? err}`);
          res.statusCode = 500;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: "The server hit an error. See the terminal for details." }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), vercelApiDev()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: { port: 5173 },
});
