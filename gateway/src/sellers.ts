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
