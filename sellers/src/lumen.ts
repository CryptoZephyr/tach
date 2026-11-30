// Lumen: model replies. Guarantees timing and the reply field, not answer quality.
// Fault modes (test only): "honest", "drop" omits the reply field, "slow" mines blocks before answering.
import { serve } from "./http.ts";
import { modelFromEnv } from "./model.ts";

const PORT = Number(process.env.PORT ?? 8832);
const RPC = process.env.RPC_URL ?? "https://rpc-test.qday.info";
const SLOW_BLOCKS = Number(process.env.SLOW_BLOCKS ?? 20);
const { model, label } = modelFromEnv(process.env);
let mode = process.env.FAULT ?? "honest";

async function mineBlocks(n: number) {
  await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "anvil_mine", params: ["0x" + n.toString(16)] }) });
}

serve(PORT, {
  "POST /answer": async (body) => {
    const prompt = body?.input?.prompt;
    if (typeof prompt !== "string" || !prompt.trim()) return { status: 400, body: { error: "prompt required" } };
    if (mode === "slow") await mineBlocks(SLOW_BLOCKS); // anvil fork only
    const reply = await model(prompt);
    const answer: Record<string, unknown> = { reply };
    if (mode === "drop") delete answer.reply;
    return { status: 200, body: answer };
  },
}, (m) => {
  if (process.env.ALLOW_FAULT_CONTROL === "1") mode = m;
});
console.log(`lumen seller on :${PORT} (model: ${label}, fault mode: ${mode})`);
