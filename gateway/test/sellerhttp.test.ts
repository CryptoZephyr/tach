import { test } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { serve } from "../../sellers/src/http.ts";

async function withServer(fn: (base: string) => Promise<void>) {
  const server = serve(0, { "POST /answer": async (b) => ({ status: 200, body: { echo: b } }) });
  await new Promise((r) => server.once("listening", r));
  try { await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); } finally { server.close(); delete process.env.SELLER_AUTH_TOKEN; }
}
const post = (base: string, body: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/answer`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body });

test("a body over 16 KB is refused", async () => {
  await withServer(async (base) => {
    assert.equal((await post(base, JSON.stringify({ a: "x".repeat(20_000) }))).status, 413);
    assert.equal((await post(base, JSON.stringify({ a: 1 }))).status, 200);
  });
});

test("with SELLER_AUTH_TOKEN set, calls without the header are refused and health stays open", async () => {
  await withServer(async (base) => {
    process.env.SELLER_AUTH_TOKEN = "s3cret";
    assert.equal((await post(base, "{}")).status, 401);
    assert.equal((await post(base, "{}", { "x-tach-auth": "wrong" })).status, 401);
    assert.equal((await post(base, "{}", { "x-tach-auth": "s3cret" })).status, 200);
    assert.equal((await fetch(`${base}/health`)).status, 200);
  });
});
