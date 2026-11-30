// Atlas: Aevum transaction lookups, answered from the chain. Promise 8 blocks, 0.1 cent per call.
// Fault modes (test only): "honest", "lie" flips the status, "slow" mines blocks before answering.
import { createPublicClient, http, defineChain, type Hex } from "viem";
import { serve } from "./http.ts";

const RPC = process.env.RPC_URL ?? "https://rpc-test.qday.info";
const PORT = Number(process.env.PORT ?? 8831);
const SLOW_BLOCKS = Number(process.env.SLOW_BLOCKS ?? 12);
const chain = defineChain({ id: Number(process.env.CHAIN_ID ?? 44005), name: "aevum", nativeCurrency: { name: "n", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
let mode = process.env.FAULT ?? "honest";

async function mineBlocks(n: number) {
  // Anvil test fork only. On the live chain, "slow" simply means waiting, and the stall case is tested on the fork.
  await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "anvil_mine", params: ["0x" + n.toString(16)] }) });
}

serve(PORT, {
  "POST /answer": async (body) => {
    const txHash = body?.input?.txHash as Hex | undefined;
    if (!txHash || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) return { status: 400, body: { error: "txHash required" } };
    if (mode === "slow") await mineBlocks(SLOW_BLOCKS);
    let r;
    try {
      r = await pub.getTransactionReceipt({ hash: txHash });
    } catch {
      return { status: 404, body: { error: "transaction not found" } };
    }
    const answer: Record<string, unknown> = {
      hash: r.transactionHash,
      status: r.status,
      block: Number(r.blockNumber),
      from: r.from,
      to: r.to,
    };
    if (mode === "lie") answer.status = r.status === "success" ? "reverted" : "success";
    return { status: 200, body: answer };
  },
}, (m) => {
  if (process.env.ALLOW_FAULT_CONTROL === "1") mode = m;
});
console.log(`atlas seller on :${PORT} (fault mode: ${mode})`);
