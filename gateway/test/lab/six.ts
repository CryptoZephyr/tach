// The six cases, live on Aevum testnet against the lab listing. Run: LAB_DIR=... npx tsx test/lab/six.ts
import fs from "node:fs";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { ask } from "../../../agent/src/sdk.ts";
import { bal, labDir, pub, sleep, state, tx } from "./common.ts";
import { GW, setFault, startStack, stopStack } from "./stack.ts";

const lab = await startStack();
const agent = privateKeyToAccount(lab.buyerKey);
const listing = lab.listing!;
const okTx = lab.createdTx!; // a real transaction on the chain, so Atlas can answer for it
type Row = { name: string; expect: string; outcome: string; ticket?: string; final?: string; buyerDelta?: string; note?: string };
const rows: Row[] = [];

async function one(name: string, mode: string, expect: string, input: string, expectFinal: "paid" | "refunded") {
  await setFault(mode);
  const before = await bal(agent.address);
  const row: Row = { name, expect, outcome: "" };
  try {
    const r = await ask({ gatewayUrl: GW, listing: "atlas", input: { txHash: input }, account: agent });
    row.ticket = r.ticketId;
    row.outcome = r.status === "answered" ? `answered, within promise: ${r.withinPromise}` : `refund path: ${r.reason}`;
  } catch (e) { row.outcome = `refused before payment: ${(e as Error).message.slice(0, 120)}`; }
  rows.push(row);
  console.log(`[${name}]`, row.outcome);
  return { row, before, expectFinal };
}

const pending = [
  await one("1 Honest delivery", "honest", "answer on time, seller paid", okTx, "paid"),
  await one("2 Bad input", "honest", "rejected before any payment", "0x1234", "paid"),
  await one("3 Missing promised field", "missing", "no stamp, refund", okTx, "refunded"),
  await one("4 Lying seller", "lie", "answer contradicts the chain, no stamp, refund", okTx, "refunded"),
  await one("5 Late answer", "slow", "answer after the promise, no stamp, refund", okTx, "refunded"),
  await one("6 Seller never answers", "silent", "nothing delivered, refund", okTx, "refunded"),
];
await setFault("honest");

// Wait for every ticket to reach its final on-chain state with no human pushing it.
const deadline = Date.now() + 8 * 60_000;
for (const p of pending) {
  if (!p.row.ticket) { p.row.final = "no ticket created"; p.row.buyerDelta = "0"; continue; }
  while (Date.now() < deadline) {
    const s = await state(listing, p.row.ticket as Hex);
    if (s === "paid" || s === "refunded") { p.row.final = s; break; }
    await sleep(4000);
  }
  p.row.final ??= "still open at the deadline";
}
const after = await bal(agent.address);
const start = pending[0]!.before;
const net = (after as bigint) - (start as bigint);
let bad = 0;
for (const p of pending) {
  const want = p.row.name.startsWith("2") ? "no ticket created" : p.expectFinal;
  const pass = p.row.final === want;
  if (!pass) bad++;
  p.row.note = pass ? "PASS" : `FAIL, wanted ${want}`;
}
const health = await (await fetch(`${GW}/health`)).json();
console.log(JSON.stringify({ listing, rows, buyerNetMicroTusd8: net.toString(), health }, null, 2));
fs.writeFileSync(`${labDir()}/six.json`, JSON.stringify({ listing, rows, buyerNetMicroTusd8: net.toString(), health, at: new Date().toISOString() }, null, 2));
stopStack();
process.exit(bad ? 1 : 0);
