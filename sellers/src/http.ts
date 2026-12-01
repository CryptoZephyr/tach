import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

export type Route = (body: any) => Promise<{ status: number; body: unknown }>;

/// Minimal JSON server for a seller. POST /answer is the seller endpoint. POST /__fault is test-only.
export function serve(port: number, routes: Record<string, Route>, control?: (mode: string) => void) {
  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    };
    try {
      let raw = "";
      for await (const c of req) raw += c;
      const path = (req.url ?? "/").split("?")[0];
      if (req.method === "GET" && path === "/health") {
        return send(200, { ok: true });
      }
      if (req.method === "POST" && path === "/__fault" && control) {
        control(JSON.parse(raw || "{}").mode);
        return send(200, { ok: true });
      }
      const route = routes[`${req.method} ${path}`];
      if (!route) return send(404, { error: "not found" });
      const r = await route(raw ? JSON.parse(raw) : {});
      send(r.status, r.body);
    } catch (e) {
      send(500, { error: (e as Error).message });
    }
  }).listen(port);
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
