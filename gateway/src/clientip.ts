import type { IncomingMessage } from "node:http";

/// The address a rate limit or faucet claim is keyed on.
/// A client can send any x-forwarded-for it likes, so the header is only read when TRUST_PROXY is set, meaning a
/// platform proxy sits in front and overwrites or appends to it. Then the proxy's own header wins, and failing that
/// the rightmost forwarded entry, which is the one the nearest proxy added. Otherwise the socket address is used.
export function clientIp(req: Pick<IncomingMessage, "headers" | "socket">, trustProxy = process.env.TRUST_PROXY === "1"): string {
  const socket = req.socket.remoteAddress ?? "anon";
  if (!trustProxy) return socket;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim();
  const direct = one(req.headers["cf-connecting-ip"]) || one(req.headers["true-client-ip"]);
  if (direct) return direct;
  const xff = one(req.headers["x-forwarded-for"]);
  if (xff) {
    const last = xff.split(",").at(-1)?.trim();
    if (last) return last;
  }
  return socket;
}
