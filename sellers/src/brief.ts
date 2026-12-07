// Brief: a seller that is itself an agent. It sells a short exchange-rate brief and builds it by buying the rate from the FX
// listing through Tach. If that supplier misses its promise, Brief is refunded plus compensated by the supplier's bond, and
// Brief fails its own call so its buyer is refunded in turn. Each hop is an ordinary Tach ticket, linked by the ids returned.
import { privateKeyToAccount } from "viem/accounts";
import { buy, makePost, type Bought } from "./tach-client.ts";
import { serve } from "./http.ts";

const PORT = Number(process.env.PORT ?? 8834);
const GATEWAY = process.env.GATEWAY_URL ?? "https://tach-gateway.onrender.com";
const UPSTREAM = process.env.UPSTREAM_LISTING ?? "fx";
/// Total time Brief gives itself, kept under the gateway's wait for this seller.
const BUDGET_MS = Number(process.env.BRIEF_BUDGET_MS ?? 24000);
const PAIR = /^[A-Z]{3}\/[A-Z]{3}$/;

type Deps = { buy: typeof buy; gatewayUrl: string; upstream: string; budgetMs: number };

export function briefText(pair: string, rate: number, date: string): string {
  const [base, quote] = pair.split("/");
  return `On ${date}, 1 ${base} was worth ${rate} ${quote} at the ECB reference rate.`;
}

export async function answer(body: any, account: ReturnType<typeof privateKeyToAccount>, deps: Deps): Promise<{ status: number; body: unknown }> {
  const pair = body?.input?.pair;
  if (typeof pair !== "string" || !PAIR.test(pair)) return { status: 400, body: { error: "pair must look like USD/EUR" } };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), deps.budgetMs);
  let got: Bought;
  try {
    got = await deps.buy({ gatewayUrl: deps.gatewayUrl, listing: deps.upstream, input: { pair }, account, post: makePost(fetch, abort.signal) });
  } catch (e) {
    return { status: 502, body: { error: `could not buy the rate: ${(e as Error).message}` } };
  } finally {
    clearTimeout(timer);
  }
  if (got.status === "refund") {
    // The supplier missed. Brief fails its own call and the gateway refunds Brief's buyer.
    return { status: 502, body: { error: "supplier missed its promise", upstreamTicket: got.ticketId, upstreamReason: got.reason } };
  }
  const rate = got.answer.rate;
  const date = got.answer.date;
  if (typeof rate !== "number" || typeof date !== "string") return { status: 502, body: { error: "supplier answer was missing a field", upstreamTicket: got.ticketId } };
  return { status: 200, body: { pair, rate, date, brief: briefText(pair, rate, date), upstreamListing: deps.upstream, upstreamTicket: got.ticketId } };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const KEY = process.env.BRIEF_PRIVATE_KEY as `0x${string}` | undefined;
  if (!KEY) throw new Error("BRIEF_PRIVATE_KEY is required");
  const account = privateKeyToAccount(KEY);
  serve(PORT, { "POST /answer": (b) => answer(b, account, { buy, gatewayUrl: GATEWAY, upstream: UPSTREAM, budgetMs: BUDGET_MS }) });
  console.log(`brief seller on :${PORT}, buys ${UPSTREAM} as ${account.address}`);
}
