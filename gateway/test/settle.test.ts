import { test } from "node:test";
import assert from "node:assert/strict";
import { decide } from "../src/settle.ts";

test("collects a delivered open ticket inside the window", () => {
  assert.equal(decide({ state: 1, stage: "delivered", head: 100, settlesAt: 120 }), "collect");
  assert.equal(decide({ state: 1, stage: "delivered", head: 120, settlesAt: 120 }), "collect");
});

test("waits on tickets that are not delivered yet", () => {
  assert.equal(decide({ state: 1, stage: "bought", head: 100, settlesAt: 120 }), "skip");
  assert.equal(decide({ state: 1, stage: "request_stamped", head: 100, settlesAt: 120 }), "skip");
});

test("refunds anything still open after the window, delivered or not", () => {
  assert.equal(decide({ state: 1, stage: "bought", head: 121, settlesAt: 120 }), "refund");
  assert.equal(decide({ state: 1, stage: "request_stamped", head: 121, settlesAt: 120 }), "refund");
  assert.equal(decide({ state: 1, stage: "delivered", head: 121, settlesAt: 120 }), "refund");
});

test("never touches tickets already paid or refunded", () => {
  assert.equal(decide({ state: 2, stage: "delivered", head: 100, settlesAt: 120 }), "skip");
  assert.equal(decide({ state: 3, stage: "bought", head: 500, settlesAt: 120 }), "skip");
});

import { Settler } from "../src/settle.ts";
import { Store } from "../src/store.ts";
import type { ChainClients } from "../src/chain.ts";

test("refunds an open ticket the database never recorded, once its window has closed", async () => {
  const LISTING = "0x1111111111111111111111111111111111111111";
  const OLD = "0x" + "aa".repeat(32);
  const FRESH = "0x" + "bb".repeat(32);
  const PAID = "0x" + "cc".repeat(32);
  const sent: string[] = [];
  const state: Record<string, number> = { [OLD]: 1, [FRESH]: 1, [PAID]: 2 };
  const settles: Record<string, number> = { [OLD]: 500, [FRESH]: 5_000, [PAID]: 500 };
  const logs = [OLD, FRESH, PAID].map((ticketId) => ({ address: LISTING, args: { ticketId } }));
  const chain = {
    account: { address: "0x2222222222222222222222222222222222222222" },
    gasSpent: { wei: 0n },
    nonce: { next: 0 },
    withLock: <T>(fn: () => Promise<T>) => fn(),
    walletClient: { chain: undefined, writeContract: async (p: { args: string[] }) => { sent.push(p.args[0]!); return "0xhash"; } },
    publicClient: {
      getBlockNumber: async () => 1_000n,
      getLogs: async () => logs,
      readContract: async (p: { functionName: string; args: string[] }) =>
        p.functionName === "tickets" ? [0, 0, 0, 0, state[p.args[0]!]] : BigInt(settles[p.args[0]!]!),
      waitForTransactionReceipt: async () => ({ status: "success", gasUsed: 1n, effectiveGasPrice: 1n }),
    },
  } as unknown as ChainClients;
  const settler = new Settler({ store: new Store(":memory:"), chain, listings: () => [LISTING as `0x${string}`], scanLookbackBlocks: 500, log: () => {} });
  const settled = async () => { for (let i = 0; i < 100 && sent.length === 0; i++) await new Promise((r) => setTimeout(r, 10)); await new Promise((r) => setTimeout(r, 30)); };
  await settler.pass(); // the orphan scan runs in the background, so the pass itself returns at once
  await settled();
  assert.deepEqual(sent, [OLD]);
  assert.equal(settler.counts.orphansFound, 1);
  await settler.pass(); // does not refund twice
  await settled();
  assert.deepEqual(sent, [OLD]);
});

import { sendAndWait } from "../src/chain.ts";
test("a stale nonce is re-read once and the send is retried", async () => {
  let calls = 0;
  const chain = {
    account: { address: "0x2222222222222222222222222222222222222222" },
    gasSpent: { wei: 0n }, nonce: { next: 5 as number | null },
    withLock: <T>(fn: () => Promise<T>) => fn(),
    walletClient: { chain: undefined, writeContract: async (p: { nonce: number }) => { calls++; if (p.nonce === 5) throw new Error("nonce too low"); return "0xok"; } },
    publicClient: { getTransactionCount: async () => 9, waitForTransactionReceipt: async () => ({ status: "success", gasUsed: 1n, effectiveGasPrice: 1n }) },
  } as unknown as ChainClients;
  const r = await sendAndWait(chain, { address: "0x1111111111111111111111111111111111111111", abi: [], functionName: "x" } as never);
  assert.equal(r.hash, "0xok");
  assert.equal(calls, 2);
  assert.equal(chain.nonce.next, 10);
});
