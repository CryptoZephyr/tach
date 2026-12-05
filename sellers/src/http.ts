import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

const MAX_BODY_BYTES = 16 * 1024;

export type Route = (body: any) => Promise<{ status: number; body: unknown }>;

/// Minimal JSON server for a seller. POST /answer is the seller endpoint. POST /__fault is test-only.
export function serve(port: number, routes: Record<string, Route>, control?: (mode: string) => void) {
  return createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
    };
    try {
      const path = (req.url ?? "/").split("?")[0];
      if (req.method === "GET" && path === "/health") {
        return send(200, { ok: true });
      }
      // When SELLER_AUTH_TOKEN is set, only the gateway (which holds the same value) may call a route.
      const token = process.env.SELLER_AUTH_TOKEN;
      if (token && req.headers["x-tach-auth"] !== token) return send(401, { error: "unauthorized" });
      const declared = Number(req.headers["content-length"] ?? 0);
      if (declared > MAX_BODY_BYTES) { req.resume(); return send(413, { error: "body too large" }); }
      let raw = "";
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > MAX_BODY_BYTES) { req.destroy(); return send(413, { error: "body too large" }); }
        raw += c;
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
