import { test } from "node:test";
import assert from "node:assert/strict";
import type { PublicClient } from "viem";
import { runChecks } from "../src/checks.ts";
import type { ListingSpec } from "../src/listings.ts";

const HASH = `0x${"ab".repeat(32)}` as const;
const FROM = "0x00000000000000000000000000000000000000aa";
const spec = { chainCheck: "tx", responseFields: ["hash", "status", "block", "from", "to"] } as unknown as ListingSpec;

function client(to: string | null): PublicClient {
  return {
    getTransactionReceipt: async () => ({ status: "success", blockNumber: 7n, from: FROM, to }),
  } as unknown as PublicClient;
}

const answer = (to: string | null) => ({ hash: HASH, status: "success", block: 7, from: FROM, to });

test("a contract-creation transaction (to is null) passes the chain check", async () => {
  const out = await runChecks({ spec, input: { txHash: HASH }, response: answer(null), publicClient: client(null) });
  assert.deepEqual(out, { ok: true });
});

test("a null recipient is rejected when the chain says there was one", async () => {
  const out = await runChecks({ spec, input: { txHash: HASH }, response: answer(null), publicClient: client("0x00000000000000000000000000000000000000bb") });
  assert.equal(out.ok, false);
});

test("a missing to key is still a missing field", async () => {
  const { to: _to, ...noTo } = answer(null);
  const out = await runChecks({ spec, input: { txHash: HASH }, response: noTo, publicClient: client(null) });
  assert.equal(out.ok, false);
});

test("a normal transfer still passes", async () => {
  const to = "0x00000000000000000000000000000000000000bb";
  const out = await runChecks({ spec, input: { txHash: HASH }, response: answer(to), publicClient: client(to) });
  assert.deepEqual(out, { ok: true });
});
