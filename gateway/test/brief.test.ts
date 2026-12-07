import { test } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { answer, briefText } from "../../sellers/src/brief.ts";
import type { Bought } from "../../sellers/src/tach-client.ts";

const account = privateKeyToAccount(generatePrivateKey());
const mk = (r: Bought | Error) => ({
  buy: (async () => { if (r instanceof Error) throw r; return r; }) as never,
  gatewayUrl: "http://gw.test",
  upstream: "fx",
  budgetMs: 1000,
});
const ok: Bought = { status: "answered", ticketId: "0xaa", price: "5000", answer: { base: "USD", quote: "EUR", rate: 0.92, date: "2026-12-07" }, deliveryBlock: 5, withinPromise: true };
const missed: Bought = { status: "refund", ticketId: "0xbb", price: "5000", compensation: "5000", reason: "seller did not deliver", httpStatus: 502 };

test("a delivered supplier answer becomes a brief that names the supplier ticket", async () => {
  const r = await answer({ input: { pair: "USD/EUR" } }, account, mk(ok));
  assert.equal(r.status, 200);
  const b = r.body as Record<string, unknown>;
  assert.equal(b.rate, 0.92);
  assert.equal(b.upstreamTicket, "0xaa");
  assert.equal(b.brief, briefText("USD/EUR", 0.92, "2026-12-07"));
});

test("a supplier that missed makes Brief fail its own call, so its buyer is refunded", async () => {
  const r = await answer({ input: { pair: "USD/EUR" } }, account, mk(missed));
  assert.equal(r.status, 502);
  assert.equal((r.body as Record<string, unknown>).upstreamTicket, "0xbb");
});

test("a bad pair is refused before anything is bought", async () => {
  let bought = false;
  const deps = { ...mk(ok), buy: (async () => { bought = true; return ok; }) as never };
  assert.equal((await answer({ input: { pair: "usd-eur" } }, account, deps)).status, 400);
  assert.equal((await answer({}, account, deps)).status, 400);
  assert.equal(bought, false);
});

test("a failed buy is a 502, not a crash", async () => {
  const r = await answer({ input: { pair: "USD/EUR" } }, account, mk(new Error("quote refused (429)")));
  assert.equal(r.status, 502);
});

test("a supplier answer with no rate is not passed on as a brief", async () => {
  const bad: Bought = { ...ok, answer: { base: "USD", quote: "EUR", date: "2026-12-07" } };
  assert.equal((await answer({ input: { pair: "USD/EUR" } }, account, mk(bad))).status, 502);
});

// The cascade money. All amounts in tUSD8 micro units. Every listing pays 100% compensation from its bond.
function brief(priceOut: bigint, priceIn: bigint, feeBps: bigint, miss: boolean) {
  if (!miss) return priceOut - (priceOut * feeBps) / 10_000n - priceIn; // collects, pays its supplier
  const innerComp = priceIn; // supplier refunds the price and pays 100% compensation, so the net gain is the compensation
  const outerComp = priceOut; // Brief refunds its buyer from escrow and pays 100% compensation from its own bond
  return innerComp - outerComp;
}

test("on a miss Brief loses only its margin, not the price it paid", () => {
  const win = brief(5500n, 5000n, 300n, false);
  const loss = brief(5500n, 5000n, 300n, true);
  assert.equal(win, 335n);
  assert.equal(loss, -500n);
  // Without the cascade Brief would eat the whole outer compensation.
  assert.ok(-loss < 5500n);
});
