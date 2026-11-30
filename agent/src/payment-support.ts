// Payment-support agent: answers "did my payment go through?" for an Aevum transaction.
// Step 1 buys an Atlas lookup. Step 2 buys a Lumen reply that writes the customer answer from Atlas's facts.
// Prints each call's cost and any refund, then totals.
import { privateKeyToAccount } from "viem/accounts";
import { ask, type AskResult } from "./sdk.ts";

const GATEWAY = process.env.GATEWAY_URL ?? "http://127.0.0.1:8811";
const KEY = process.env.AGENT_PRIVATE_KEY as `0x${string}` | undefined;
const txHash = process.argv[2];
if (!KEY) throw new Error("AGENT_PRIVATE_KEY is required");
if (!txHash) throw new Error("usage: payment-support <txHash>");
const account = privateKeyToAccount(KEY);

type Line = { call: string; result: AskResult };
const lines: Line[] = [];

const lookup = await ask({ gatewayUrl: GATEWAY, listing: "atlas", input: { txHash }, account });
lines.push({ call: "atlas lookup", result: lookup });

let reply: AskResult | null = null;
if (lookup.status === "answered") {
  const a = lookup.answer as { status: string; block: number };
  const prompt = `Transaction ${txHash} has status ${a.status} and was recorded in block ${a.block}. Question from the customer: did my payment go through? Reply in two sentences.`;
  reply = await ask({ gatewayUrl: GATEWAY, listing: "lumen", input: { prompt }, account });
  lines.push({ call: "lumen reply", result: reply });
}

const money = (x: string) => `${(Number(x) / 1e6).toFixed(6)} tUSD8`;
let spent = 0n;
let refunded = 0n;
let compensation = 0n;
for (const { call, result } of lines) {
  if (result.status === "answered") {
    spent += BigInt(result.price);
    console.log(`${call}: answered, cost ${money(result.price)}, delivered at block ${result.deliveryBlock}`);
  } else {
    refunded += BigInt(result.price);
    compensation += BigInt(result.compensation);
    console.log(`${call}: REFUNDED, cost ${money(result.price)} returned plus ${money(result.compensation)} compensation (${result.reason})`);
  }
}
console.log("");
if (reply?.status === "answered") {
  console.log(`Customer reply: ${(reply.answer as { reply: string }).reply}`);
} else if (lookup.status === "answered") {
  console.log("Customer reply: not sent, the Lumen call was refunded.");
} else {
  console.log("Customer reply: not sent, the lookup was refunded.");
}
console.log(`Totals: spent ${money(spent.toString())}, refunded ${money(refunded.toString())}, compensation earned ${money(compensation.toString())}`);
