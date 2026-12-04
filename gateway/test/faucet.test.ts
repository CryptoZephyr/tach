import { test } from "node:test";
import assert from "node:assert/strict";
import type { Address } from "viem";
import { Faucet } from "../src/faucet.ts";
import { Store } from "../src/store.ts";

const TOKEN = "0x456569838f1d43009A91ebA4263147Afd7233483" as Address;
const FAUCET = "0x1111111111111111111111111111111111111111" as Address;
const a = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;

function make(opts: { faucetBalance?: bigint; held?: Record<string, bigint>; failSend?: boolean; perIp?: number } = {}) {
  const balances: Record<string, bigint> = { [FAUCET.toLowerCase()]: opts.faucetBalance ?? 100_000n, ...(opts.held ?? {}) };
  const sent: { to: string; value: bigint }[] = [];
  const chain: any = {
    account: { address: FAUCET },
    withLock: (fn: () => Promise<unknown>) => fn(),
    gasSpent: { wei: 0n },
    nonce: { next: null },
    walletClient: { chain: {}, writeContract: async (p: any) => { if (opts.failSend) throw new Error("boom"); sent.push({ to: String(p.args[0]).toLowerCase(), value: p.args[1] }); balances[String(p.args[0]).toLowerCase()] = (balances[String(p.args[0]).toLowerCase()] ?? 0n) + p.args[1]; return "0xabc"; } },
    publicClient: {
      readContract: async (p: any) => balances[String(p.args[0]).toLowerCase()] ?? 0n,
      getTransactionCount: async () => 0,
      waitForTransactionReceipt: async () => ({ status: "success", gasUsed: 1n, effectiveGasPrice: 1n }),
    },
  };
  const faucet = new Faucet({ store: new Store(":memory:"), chain, token: TOKEN, amount: 20_000n, perIpPerDay: opts.perIp ?? 3, now: () => 1_000_000 });
  return { faucet, sent };
}

test("a new wallet gets its tokens once", async () => {
  const { faucet, sent } = make();
  const first = await faucet.claim(a(1), "1.1.1.1");
  assert.equal(first.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.value, 20_000n);
  // the wallet now holds the tokens, and has also claimed, so a second try is refused either way
  assert.equal((await faucet.claim(a(1), "1.1.1.1")).status, 409);
  assert.equal(sent.length, 1);
});

test("bad addresses and wallets that already have enough are refused without a transfer", async () => {
  const { faucet, sent } = make({ held: { [a(2)]: 50_000n } });
  assert.equal((await faucet.claim("nope", "x")).status, 400);
  assert.equal((await faucet.claim(a(2), "x")).status, 409);
  assert.equal(sent.length, 0);
});

test("one network cannot drain it, and an empty faucet says so", async () => {
  const { faucet } = make({ perIp: 2 });
  assert.equal((await faucet.claim(a(3), "9.9.9.9")).status, 200);
  assert.equal((await faucet.claim(a(4), "9.9.9.9")).status, 200);
  assert.equal((await faucet.claim(a(5), "9.9.9.9")).status, 429);
  assert.equal((await faucet.claim(a(6), "8.8.8.8")).status, 200);
  const empty = make({ faucetBalance: 0n });
  assert.equal((await empty.faucet.claim(a(7), "7.7.7.7")).status, 503);
});

test("a failed transfer frees the claim so the wallet can try again", async () => {
  const bad = make({ failSend: true });
  assert.equal((await bad.faucet.claim(a(8), "6.6.6.6")).status, 502);
  const ok = make();
  assert.equal((await ok.faucet.claim(a(8), "6.6.6.6")).status, 200);
});
