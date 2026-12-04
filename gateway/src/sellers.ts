export type SellerReply =
  | { kind: "ok"; status: number; body: unknown }
  | { kind: "timeout" }
  | { kind: "error"; message: string };

/// Forwards the request to a seller over HTTP. Anything but a 2xx JSON answer counts as no delivery.
export async function callSeller(url: string, body: unknown, timeoutMs: number): Promise<SellerReply> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return { kind: "error", message: `seller returned non-JSON (status ${res.status})` };
    }
    return { kind: "ok", status: res.status, body: parsed };
  } catch (e) {
    const err = e as { name?: string; message?: string };
    if (err.name === "TimeoutError" || err.name === "AbortError") return { kind: "timeout" };
    return { kind: "error", message: err.message ?? "seller unreachable" };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Sellers that registered themselves are not trusted. The gateway forwards to them over HTTPS only, refuses private
// and internal addresses at connect time (so a DNS answer cannot change between the check and the call), follows no
// redirects and caps the size of the answer.

import { lookup as dnsLookup } from "node:dns";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

/// True for addresses a seller must never point the gateway at: loopback, private, link-local, metadata, CGNAT,
/// multicast and the unspecified address, for IPv4 and IPv6.
export function isPrivateAddress(ip: string): boolean {
  if (ip.startsWith("::ffff:")) return isPrivateAddress(ip.slice(7));
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  const v = ip.toLowerCase();
  return v === "::" || v === "::1" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb") || v.startsWith("ff");
}

/// Checks a seller URL the way registration and every call do. Returns a reason if it is refused.
export async function checkSellerUrl(raw: string): Promise<string | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return "the seller URL is not a valid URL"; }
  if (u.protocol !== "https:") return "the seller URL must start with https://";
  if (u.username || u.password) return "the seller URL must not carry a username or password";
  if (u.port && u.port !== "443") return "the seller URL must use the standard HTTPS port";
  if (raw.length > 300) return "the seller URL is too long";
  if (isIP(u.hostname) && isPrivateAddress(u.hostname)) return "the seller URL points at a private address";
  const addrs = await new Promise<string[]>((resolve) =>
    dnsLookup(u.hostname, { all: true }, (err, res) => resolve(err ? [] : res.map((r) => r.address))));
  if (addrs.length === 0) return "the seller URL does not resolve";
  if (addrs.some(isPrivateAddress)) return "the seller URL resolves to a private address";
  return null;
}

const MAX_ANSWER_BYTES = 256 * 1024;

export function callSellerSafe(url: string, body: unknown, timeoutMs: number): Promise<SellerReply> {
  return new Promise((resolve) => {
    let u: URL;
    try { u = new URL(url); } catch { return resolve({ kind: "error", message: "bad seller URL" }); }
    if (u.protocol !== "https:") return resolve({ kind: "error", message: "seller URL is not https" });
    const payload = JSON.stringify(body);
    const req = httpsRequest(
      u,
      {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(payload) },
        timeout: timeoutMs,
        // Connect only to public addresses. This runs for the real connection, so it cannot be raced.
        lookup: (host, opts, cb) =>
          dnsLookup(host, { ...(opts as object), all: true }, (err, addrs) => {
            const list = (addrs ?? []) as { address: string; family: number }[];
            if (err || list.length === 0) return (cb as Function)(err ?? new Error("no address"));
            if (list.some((a) => isPrivateAddress(a.address))) return (cb as Function)(new Error("private address refused"));
            if ((opts as { all?: boolean }).all) return (cb as Function)(null, list);
            (cb as Function)(null, list[0]!.address, list[0]!.family);
          }),
      },
      (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400) { res.resume(); return resolve({ kind: "error", message: "seller redirected, not followed" }); }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          size += c.length;
          if (size > MAX_ANSWER_BYTES) { req.destroy(); return resolve({ kind: "error", message: "seller answer too large" }); }
          chunks.push(c);
        });
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          try { resolve({ kind: "ok", status: res.statusCode ?? 0, body: JSON.parse(text) }); }
          catch { resolve({ kind: "error", message: `seller returned non-JSON (status ${res.statusCode})` }); }
        });
      },
    );
    req.on("timeout", () => { req.destroy(); resolve({ kind: "timeout" }); });
    req.on("error", (e) => resolve(e.message === "socket hang up" ? { kind: "timeout" } : { kind: "error", message: e.message }));
    req.end(payload);
  });
}
