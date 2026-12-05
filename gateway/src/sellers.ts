export type SellerReply =
  | { kind: "ok"; status: number; body: unknown }
  | { kind: "timeout" }
  | { kind: "error"; message: string };

/// Forwards the request to a seller over HTTP. Anything but a 2xx JSON answer counts as no delivery.
export async function callSeller(url: string, body: unknown, timeoutMs: number): Promise<SellerReply> {
  try {
    const res = await fetch(url, {
      method: "POST",
      // The shared secret goes only to sellers named in the gateway's own config. Registered sellers are third parties and never see it.
      headers: { "content-type": "application/json", ...(process.env.SELLER_AUTH_TOKEN ? { "x-tach-auth": process.env.SELLER_AUTH_TOKEN } : {}) },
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
/// Expands an IPv6 literal into its 16 bytes, or null if it is not one.
function ipv6Bytes(ip: string): number[] | null {
  if (isIP(ip) !== 6) return null;
  let text = ip.toLowerCase().split("%")[0]!;
  // A dotted IPv4 tail (::ffff:1.2.3.4) becomes two hex groups.
  const dotted = text.match(/^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) {
    const o = dotted.slice(2).map(Number) as [number, number, number, number];
    text = `${dotted[1]}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`;
  }
  const [head, tail] = text.split("::");
  const h = head ? head.split(":") : [];
  const t = tail === undefined ? [] : tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  if (groups.length !== 8) return null;
  return groups.flatMap((g) => { const n = parseInt(g, 16); return [n >> 8, n & 255]; });
}

function isPrivateV4(a: number, b: number): boolean {
  return (
    a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  );
}

/// True for any address a seller must never be reached on: loopback, private, link-local, metadata, multicast, and
/// the IPv6 forms that carry an IPv4 address inside them (mapped, compatible, NAT64, 6to4).
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return isPrivateV4(a, b);
  }
  const x = ipv6Bytes(ip);
  if (!x) return true; // not an address we can read, so refuse it
  const zeros = (from: number, to: number) => x.slice(from, to).every((v) => v === 0);
  if (zeros(0, 16) || (zeros(0, 15) && x[15] === 1)) return true; // :: and ::1
  // ::ffff:a.b.c.d (mapped) and ::a.b.c.d (compatible) carry an IPv4 address in the last 4 bytes
  if (zeros(0, 10) && ((x[10] === 0xff && x[11] === 0xff) || (x[10] === 0 && x[11] === 0))) return isPrivateV4(x[12]!, x[13]!);
  // 64:ff9b::/96 NAT64 carries one too, and 64:ff9b:1::/48 is local-use NAT64
  if (x[0] === 0x00 && x[1] === 0x64 && x[2] === 0xff && x[3] === 0x9b) {
    if (zeros(4, 12)) return isPrivateV4(x[12]!, x[13]!);
    if (x[4] === 0 && x[5] === 1) return true;
  }
  // 2002::/16 is 6to4, with the IPv4 address in bytes 2 to 5
  if (x[0] === 0x20 && x[1] === 0x02) return isPrivateV4(x[2]!, x[3]!);
  if ((x[0]! & 0xfe) === 0xfc) return true; // fc00::/7 unique local
  if (x[0] === 0xfe && (x[1]! & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (x[0] === 0xff) return true; // multicast
  if (x[0] === 0x20 && x[1] === 0x01 && x[2] === 0x0d && x[3] === 0xb8) return true; // documentation
  return false;
}

/// Node skips the lookup hook when the host is already an IP, so a literal address is checked here instead.
export function isPrivateLiteralHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, "");
  return isIP(h) !== 0 && isPrivateAddress(h);
}

/// DNS lookup that refuses private answers. Passed to http requests, so the address checked is the address connected to.
export function publicOnlyLookup(host: string, opts: object, cb: Function): void {
  dnsLookup(host, { ...opts, all: true }, (err, addrs) => {
    const list = (addrs ?? []) as { address: string; family: number }[];
    if (err || list.length === 0) return cb(err ?? new Error("no address"));
    if (list.some((a) => isPrivateAddress(a.address))) return cb(new Error("private address refused"));
    if ((opts as { all?: boolean }).all) return cb(null, list);
    cb(null, list[0]!.address, list[0]!.family);
  });
}

/// GET {origin}/health on a registered seller, connecting only to public addresses. True on a 2xx answer.
export function probeSeller(rawUrl: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let u: URL;
    try { u = new URL(rawUrl); } catch { return resolve(false); }
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return resolve(false);
    if (isPrivateLiteralHost(u.hostname)) return resolve(false);
    const req = httpsRequest(`${u.origin}/health`, { method: "GET", timeout: timeoutMs, lookup: publicOnlyLookup as never }, (res) => {
      res.resume();
      resolve((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300);
    });
    req.on("timeout", () => { req.destroy(); resolve(false); });
    req.on("error", () => resolve(false));
    req.end();
  });
}

/// Checks a seller URL the way registration and every call do. Returns a reason if it is refused.
export async function checkSellerUrl(raw: string): Promise<string | null> {
  let u: URL;
  try { u = new URL(raw); } catch { return "the seller URL is not a valid URL"; }
  if (u.protocol !== "https:") return "the seller URL must start with https://";
  if (u.username || u.password) return "the seller URL must not carry a username or password";
  if (u.port && u.port !== "443") return "the seller URL must use the standard HTTPS port";
  if (raw.length > 300) return "the seller URL is too long";
  if (isPrivateLiteralHost(u.hostname)) return "the seller URL points at a private address";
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
    if (isPrivateLiteralHost(u.hostname)) return resolve({ kind: "error", message: "private address refused" });
    const payload = JSON.stringify(body);
    const req = httpsRequest(
      u,
      {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": Buffer.byteLength(payload) },
        timeout: timeoutMs,
        // Connect only to public addresses. This runs for the real connection, so it cannot be raced.
        lookup: publicOnlyLookup as never,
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
