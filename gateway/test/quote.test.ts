import { test } from "node:test";
import assert from "node:assert/strict";
import type { Address, Hex } from "viem";
import { createApp } from "../src/app.ts";
import type { ListingRegistry } from "../src/listings.ts";
import { buildQuote, purchaseNonce, validateInput, type ListingTerms } from "../src/quote.ts";
import { Store } from "../src/store.ts";

const LISTING = "0x8D76D57D227FAC7d7EcB3a9C7d7B4d9c8e985f31" as Address;
const AGENT = "0xeFb2d8441a01Ff1260879adf125aBda30F85f9e5" as Address;
const TOKEN = "0x456569838f1d43009A91ebA4263147Afd7233483" as Address;
const CHAIN = { chainId: 44005, token: TOKEN, tokenName: "tUSD8", tokenVersion: "2" };
const ATLAS = {
  id: "atlas",
  address: LISTING,
  description: "t",
  inputRules: [{ field: "txHash", kind: "txHash" as const }],
  responseFields: ["hash"],
  sellerUrl: "http://unused",
  sellerTimeoutMs: 1000,
};
const LUMEN = {
  id: "lumen",
  address: LISTING,
  description: "t",
  inputRules: [{ field: "prompt", kind: "text" as const, maxLength: 20 }],
  responseFields: ["reply"],
  sellerUrl: "http://unused",
  sellerTimeoutMs: 1000,
};
const REGISTRY: ListingRegistry = { atlas: ATLAS, lumen: LUMEN };
const TERMS: ListingTerms = { price: 1_000_000n, promiseBlocks: 20n, ticketLifetime: 60n, compensationBps: 10_000n, paused: false };
const TX = "0x" + "ab".repeat(32);

function app(overrides: Partial<{ terms: ListingTerms; fail: boolean }> = {}) {
  return createApp({
    store: new Store(":memory:"),
    registry: REGISTRY,
    chain: CHAIN,
    now: () => 1_000,
    readTerms: async () => {
      if (overrides.fail) throw new Error("rpc down");
      return overrides.terms ?? TERMS;
    },
  });
}

test("validateInput accepts a well-formed tx hash and lowercases it", () => {
  const v = validateInput(ATLAS, { txHash: TX.toUpperCase().replace("0X", "0x") });
  assert.equal(v.ok, true);
  if (v.ok) assert.equal(v.value.txHash, TX);
});

test("validateInput rejects short hashes, unknown fields and missing fields", () => {
  assert.equal(validateInput(ATLAS, { txHash: "0x1234" }).ok, false);
  const extra = validateInput(ATLAS, { txHash: TX, admin: true });
  assert.deepEqual(extra.ok ? [] : extra.errors, ["unknown field: admin"]);
  const missing = validateInput(ATLAS, {});
  assert.equal(missing.ok, false);
});

test("validateInput enforces text length and rejects blank text", () => {
  assert.equal(validateInput(LUMEN, { prompt: "short" }).ok, true);
  assert.equal(validateInput(LUMEN, { prompt: "x".repeat(21) }).ok, false);
  assert.equal(validateInput(LUMEN, { prompt: "   " }).ok, false);
});

test("purchaseNonce matches CallGuarantee.purchaseNonce on chain", () => {
  const ticket = "0x0000000000000000000000000000000000000000000000000000000000000001" as Hex;
  assert.equal(purchaseNonce(LISTING, ticket), "0x6a5aeb53e96a1d4f763e380118bd0b52e250feaf35a9e4149a95a4d823a76851");
});

test("quote price comes from the chain, never from the request", async () => {
  const r = await app().quote({ listing: "atlas", agent: AGENT, input: { txHash: TX }, price: "1" });
  assert.equal(r.status, 200);
  const body = r.body as any;
  assert.equal(body.price, "1000000");
  assert.equal(body.promiseBlocks, "20");
  assert.equal(body.typedData.message.value, "1000000");
  assert.equal(body.typedData.message.from, AGENT);
  assert.equal(body.typedData.message.to, LISTING);
  assert.equal(body.typedData.domain.chainId, 44005);
  assert.equal(body.typedData.domain.verifyingContract, TOKEN);
  assert.equal(body.expiresAt, 1_300);
});

test("quote nonce is the contract nonce for its ticket id", () => {
  const q = buildQuote({ spec: ATLAS, input: { txHash: TX }, agent: AGENT, terms: TERMS, chain: CHAIN, now: 0 });
  assert.equal(q.typedData.message.nonce, purchaseNonce(LISTING, q.ticketId));
  assert.match(q.ticketId, /^0x[0-9a-f]{64}$/);
});

test("quote rejects unknown listing, bad agent, bad input, paused listing and RPC failure", async () => {
  assert.equal((await app().quote({ listing: "nope", agent: AGENT, input: {} })).status, 404);
  assert.equal((await app().quote({ listing: "atlas", agent: "0x12", input: { txHash: TX } })).status, 400);
  const bad = await app().quote({ listing: "atlas", agent: AGENT, input: { txHash: "nope" } });
  assert.equal(bad.status, 400);
  const other = "0x1111111111111111111111111111111111111111" as Address;
  const rotated = await createApp({ store: new Store(":memory:"), registry: REGISTRY, chain: { ...CHAIN, relayer: { address: AGENT, gasSpent: { wei: 0n } } }, now: () => 1_000, readTerms: async () => ({ ...TERMS, gateway: other }) }).quote({ listing: "atlas", agent: AGENT, input: { txHash: TX } });
  assert.equal(rotated.status, 409);
  assert.equal((await app({ terms: { ...TERMS, paused: true } }).quote({ listing: "atlas", agent: AGENT, input: { txHash: TX } })).status, 409);
  assert.equal((await app({ fail: true }).quote({ listing: "atlas", agent: AGENT, input: { txHash: TX } })).status, 503);
});

test("health lists the configured listings", () => {
  const h = app().health();
  assert.deepEqual((h.body as any).listings, ["atlas", "lumen"]);
});
