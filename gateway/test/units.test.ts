import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { canonicalJson, deliveryLeaf, requestLeaf } from "../src/hashes.ts";
import { buildTree, verifyProof } from "../src/merkle.ts";
import { RateLimiter } from "../src/ratelimit.ts";
import { Store } from "../src/store.ts";
import { makeRootSigner, verifyRootSignatures } from "../src/signing.ts";

const T1 = "0x0000000000000000000000000000000000000000000000000000000000000001" as Hex;
const R1 = "0x0000000000000000000000000000000000000000000000000000000000000002" as Hex;
const S1 = "0x0000000000000000000000000000000000000000000000000000000000000003" as Hex;
const leaf = (n: number) => `0x${n.toString(16).padStart(64, "0")}` as Hex;

// Expected values read from the deployed CallGuarantee on Aevum testnet with cast call (read-only).
test("leaves match CallGuarantee.requestLeaf and deliveryLeaf on chain", () => {
  assert.equal(requestLeaf(T1, R1), "0x7fef4bf8f63cf9dd467136c679c02b5c17fcf6322d9562512bf5eb952cf7cc53");
  assert.equal(deliveryLeaf(T1, R1, S1), "0x6bf4e61b5cdb00b5d13973040b7e7c9690fc0e3e3509eabf38ee45a4fe1a3c0a");
});

test("merkle proofs verify for every leaf, for batch sizes 1 to 9", () => {
  for (let n = 1; n <= 9; n++) {
    const leaves = Array.from({ length: n }, (_, i) => leaf(i + 1));
    const tree = buildTree(leaves);
    leaves.forEach((l, i) => assert.equal(verifyProof(l, tree.proofs[i], tree.root), true, `n=${n} leaf=${i}`));
    assert.equal(verifyProof(leaf(999), tree.proofs[0], tree.root), false, `n=${n} wrong leaf`);
  }
});

test("canonicalJson ignores key order, so the same answer always hashes the same", () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
});

test("store keeps tickets and proofs across a restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "tach-store-"));
  const file = join(dir, "gw.db");
  try {
    const a = new Store(file);
    a.db.prepare(
      "INSERT INTO tickets (ticket_id, listing, listing_address, agent, input_json, request_hash, price, promise_blocks, quote_expires_at, stage, request_root, request_block, request_proof, created_at) VALUES (?, 'atlas', ?, ?, '{}', ?, '1000', 8, 0, 'request_stamped', ?, 42, '[\"0x01\"]', 0)",
    ).run(T1, "0x" + "11".repeat(20), "0x" + "22".repeat(20), R1, S1);
    a.close();
    const b = new Store(file);
    const row = (await b.db.prepare("SELECT request_root, request_block, request_proof FROM tickets WHERE ticket_id = ?").get(T1)) as Record<string, unknown>;
    assert.equal(row.request_root, S1);
    assert.equal(row.request_block, 42);
    assert.deepEqual(JSON.parse(row.request_proof as string), ["0x01"]);
    b.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("rate limiter allows the limit per minute, then resets", () => {
  let t = 0;
  const rl = new RateLimiter(2, () => t);
  assert.equal(rl.allow("a"), true);
  assert.equal(rl.allow("a"), true);
  assert.equal(rl.allow("a"), false);
  assert.equal(rl.allow("b"), true); // separate key
  t = 60_001;
  assert.equal(rl.allow("a"), true);
});

test("root signatures verify with both schemes, and fail on a different root", async () => {
  const gatewayKey = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
  const signer = makeRootSigner({ gatewayKey, mldsaSeed: "0x" + "09".repeat(32) as Hex });
  const root = leaf(77);
  const sigs = await signer.sign(root);
  assert.equal(await verifyRootSignatures(root, sigs, privateKeyToAccount(gatewayKey).address), true);
  assert.equal(await verifyRootSignatures(leaf(78), sigs, signer.address), false);
});
