// FX: ECB reference rate from Frankfurter (free, no key). Timing and fields are guaranteed, the rate is not checked on chain.
// Fault modes (test only): "honest", "drop" omits the rate field, "slow" waits past the promise.
import { serve, sleep } from "./http.ts";

const PORT = Number(process.env.PORT ?? 8833);
const SLOW_MS = Number(process.env.SLOW_MS ?? 25000);
let mode = process.env.FAULT ?? "honest";

serve(PORT, {
  "POST /answer": async (body) => {
    const pair = body?.input?.pair;
    if (typeof pair !== "string" || !/^[A-Z]{3}\/[A-Z]{3}$/.test(pair)) return { status: 400, body: { error: "pair must look like USD/EUR" } };
    const [base, quote] = pair.split("/");
    if (mode === "slow") await sleep(SLOW_MS);
    const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${base}&symbols=${quote}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return { status: 502, body: { error: `Frankfurter returned ${res.status}` } };
    const j = (await res.json()) as { date?: string; rates?: Record<string, number> };
    const rate = j.rates?.[quote];
    if (typeof rate !== "number" || !j.date) return { status: 502, body: { error: "unexpected Frankfurter response" } };
    const answer: Record<string, unknown> = { base, quote, rate, date: j.date };
    if (mode === "drop") delete answer.rate;
    return { status: 200, body: answer };
  },
}, (m) => {
  if (process.env.ALLOW_FAULT_CONTROL === "1") mode = m;
});
console.log(`fx seller on :${PORT} (fault mode: ${mode})`);
