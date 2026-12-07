// SDK: ask(listing, input) buys one guaranteed call and returns the answer, or a refund receipt.
// The agent signs one EIP-3009 authorization per call. The gateway does the buy, so the agent pays no gas.
import { type Address, type Hex } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";

export type Quote = {
  ticketId: Hex;
  listing: string;
  listingAddress: Address;
  price: string;
  promiseBlocks: string;
  compensationBps: string;
  expiresAt: number;
  typedData: { domain: any; types: any; primaryType: string; message: any };
};

export type AskResult =
  | { status: "answered"; ticketId: Hex; listing: string; price: string; answer: unknown; deliveryBlock: number; withinPromise: boolean }
  | { status: "refund"; ticketId: Hex; listing: string; price: string; compensation: string; reason: string; httpStatus: number };

export type AskOptions = {
  gatewayUrl: string;
  listing: "atlas" | "lumen" | "fx" | "brief";
  input: Record<string, string>;
  account: PrivateKeyAccount;
  fetchImpl?: typeof fetch;
};

async function json(f: typeof fetch, url: string, body: unknown) {
  const r = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
}

export async function ask(opts: AskOptions): Promise<AskResult> {
  const f = opts.fetchImpl ?? fetch;
  const q = await json(f, `${opts.gatewayUrl}/quote`, { listing: opts.listing, agent: opts.account.address, input: opts.input });
  if (q.status !== 200) throw new Error(`quote refused (${q.status}): ${JSON.stringify(q.body)}`);
  const quote = q.body as Quote;

  const td = quote.typedData;
  const signature = await opts.account.signTypedData({
    domain: td.domain,
    types: td.types,
    primaryType: td.primaryType as "ReceiveWithAuthorization",
    message: { ...td.message, value: BigInt(td.message.value), validAfter: 0n, validBefore: BigInt(td.message.validBefore) },
  });

  const c = await json(f, `${opts.gatewayUrl}/call`, { ticketId: quote.ticketId, signature });
  if (c.status === 200) {
    return {
      status: "answered",
      ticketId: quote.ticketId,
      listing: opts.listing,
      price: quote.price,
      answer: c.body.response,
      deliveryBlock: c.body.deliveryBlock,
      withinPromise: c.body.withinPromise,
    };
  }
  // Any failure after the buy is a refund: the price comes back, and the seller's bond pays compensation.
  const price = BigInt(quote.price);
  const compensation = (price * BigInt(quote.compensationBps)) / 10_000n;
  return {
    status: "refund",
    ticketId: quote.ticketId,
    listing: opts.listing,
    price: quote.price,
    compensation: compensation.toString(),
    reason: c.body.error ?? `gateway returned ${c.status}`,
    httpStatus: c.status,
  };
}
