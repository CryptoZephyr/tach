// 200 paid calls, live on Aevum testnet, against the lab listing. Run: LAB_DIR=... npx tsx test/lab/soak.ts
import fs from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { ask } from "../../../agent/src/sdk.ts";
import { bal, guaranteeAbi, labDir, pub, sleep, state } from "./common.ts";
import { GW, setFault, startStack, stopStack } from "./stack.ts";

const N = Number(process.env.SOAK_N ?? 200), C = Number(process.env.SOAK_C ?? 4);
const lab = await startStack();
await setFault("honest");
const agent = privateKeyToAccount(lab.buyerKey);
const before = await bal(agent.address);
type R = { n: number; ticket?: string; status: string; within?: boolean; ms: number; err?: string };
const results: R[] = [];
let next = 0, done = 0;
const t0 = Date.now();
async function worker() {
  while (next < N) {
    const n = next++;
    const s = Date.now();
    try {
      const r = await ask({ gatewayUrl: GW, listing: "atlas", input: { txHash: lab.createdTx! }, account: agent });
      results.push({ n, ticket: r.ticketId, status: r.status, within: r.status === "answered" ? r.withinPromise : undefined, ms: Date.now() - s });
    } catch (e) { results.push({ n, status: "error", ms: Date.now() - s, err: (e as Error).message.slice(0, 160) }); }
    if (++done % 10 === 0) console.log(`${done}/${N} done, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  }
}
await Promise.all(Array.from({ length: C }, worker));
console.log("all calls sent, waiting for settlement");

const tickets = results.filter((r) => r.ticket);
const deadline = Date.now() + 20 * 60_000;
const finals = new Map<string, string>();
while (Date.now() < deadline && finals.size < tickets.length) {
  for (const t of tickets) {
    if (finals.has(t.ticket!)) continue;
    const s = await state(lab.listing!, t.ticket as Hex);
    if (s === "paid" || s === "refunded") finals.set(t.ticket!, s);
  }
  console.log(`settled ${finals.size}/${tickets.length}`);
  if (finals.size < tickets.length) await sleep(10000);
}
const sorted = results.map((r) => r.ms).sort((a, b) => a - b);
const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
const count = (f: (r: R) => boolean) => results.filter(f).length;
const after = await bal(agent.address);
const delivered = await pub.readContract({ address: lab.listing!, abi: guaranteeAbi, functionName: "delivered" });
const refunded = await pub.readContract({ address: lab.listing!, abi: guaranteeAbi, functionName: "refunded" });
const summary = {
  listing: lab.listing, calls: N, concurrency: C, minutes: +((Date.now() - t0) / 60000).toFixed(1),
  answered: count((r) => r.status === "answered"), onTime: count((r) => r.within === true), refundPath: count((r) => r.status === "refund"), errors: count((r) => r.status === "error"),
  settledPaid: [...finals.values()].filter((v) => v === "paid").length, settledRefunded: [...finals.values()].filter((v) => v === "refunded").length, unsettled: tickets.length - finals.size,
  latencyMs: { p50: pct(0.5), p95: pct(0.95), max: sorted[sorted.length - 1] },
  buyerSpentMicroTusd8: String((before as bigint) - (after as bigint)),
  contractCounters: { delivered: Number(delivered), refunded: Number(refunded) },
  sampleErrors: results.filter((r) => r.err).slice(0, 3).map((r) => r.err),
  at: new Date().toISOString(),
};
console.log(JSON.stringify(summary, null, 2));
fs.writeFileSync(`${labDir()}/soak.json`, JSON.stringify(summary, null, 2));
stopStack();
process.exit(summary.errors || summary.unsettled ? 1 : 0);
