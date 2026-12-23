import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, statSync } from "node:fs";
import { analyzeProject } from "./analyze";
import { runFastStoreSlice } from "./faststore-slice";
import type { Target } from "./types";

/**
 * API HTTP leve, sem framework (Node puro): nesta v0 são só 2 rotas e
 * framework seria peso sem retorno. Se a API crescer (auth, uploads,
 * webhooks), o caminho é Fastify — ver README.
 *
 * Segurança: por padrão escuta só em 127.0.0.1 e analisa caminho local.
 * Antes de expor publicamente é obrigatório trocar "caminho local" por
 * upload/clone isolado em worker com sandbox (roadmap no README).
 */

const MAX_BODY_BYTES = 64 * 1024;

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(payload);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Corpo da requisição muito grande."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function createAppServer(): Server {
  return createServer((req, res) => {
    void (async () => {
      try {
        const url = new URL(req.url ?? "/", "http://localhost");

        if (req.method === "GET" && url.pathname === "/health") {
          sendJson(res, 200, { status: "ok", service: "storhe", version: "0.1.0" });
          return;
        }

        if (req.method === "POST" && url.pathname === "/analyze") {
          let body: unknown;
          try {
            body = JSON.parse(await readBody(req));
          } catch {
            sendJson(res, 400, { error: "JSON inválido no corpo da requisição." });
            return;
          }
          const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
          const path = input["path"];
          const target = input["target"];
          if (typeof path !== "string" || path.trim() === "") {
            sendJson(res, 400, { error: "Informe \"path\": caminho local do projeto a analisar." });
            return;
          }
          if (target !== "shopify" && target !== "vtex" && target !== "faststore") {
            sendJson(res, 400, { error: "Informe \"target\": \"shopify\", \"vtex\" ou \"faststore\"." });
            return;
          }
          if (!existsSync(path) || !statSync(path).isDirectory()) {
            sendJson(res, 400, { error: "Caminho não existe ou não é uma pasta." });
            return;
          }
          const dumpPath = input["dumpPath"];
          if (dumpPath !== undefined && typeof dumpPath !== "string") {
            sendJson(res, 400, { error: "\"dumpPath\" deve ser o caminho local do dump .sql." });
            return;
          }
          if (dumpPath && target !== "faststore") {
            sendJson(res, 400, { error: "\"dumpPath\" alimenta a fatia faststore; use target \"faststore\"." });
            return;
          }
          if (dumpPath && (!existsSync(dumpPath) || !statSync(dumpPath).isFile())) {
            sendJson(res, 400, { error: "Dump não encontrado no caminho informado." });
            return;
          }
          if (target === "faststore") {
            const slice = runFastStoreSlice(path, dumpPath ? { dumpPath } : {});
            sendJson(res, 200, {
              target,
              storeIr: slice.storeIr,
              validation: slice.validation,
              artifacts: slice.artifacts,
              summary: slice.summary,
              reportMarkdown: slice.reportMarkdown,
            });
            return;
          }
          const result = analyzeProject(path, target as Target);
          sendJson(res, 200, { plan: result.plan, reportMarkdown: result.reportMarkdown });
          return;
        }

        sendJson(res, 404, { error: "Rota não encontrada. Use GET /health ou POST /analyze." });
      } catch (error) {
        sendJson(res, 500, {
          error: error instanceof Error ? error.message : "Erro interno inesperado.",
        });
      }
    })();
  });
}

export function startServer(port: number): Server {
  const server = createAppServer();
  server.listen(port, "127.0.0.1", () => {
    console.log(`API ouvindo em http://127.0.0.1:${port} (GET /health, POST /analyze)`);
  });
  return server;
}
