// A small Tach buyer for sellers that buy their own inputs. It signs one EIP-3009 authorization per call and the gateway
// does the buy, so the seller pays no gas. This mirrors agent/src/sdk.ts, kept here so the seller image stays self-contained.
import type { PrivateKeyAccount } from "viem/accounts";

export type Bought =
  | { status: "answered"; ticketId: string; price: string; answer: Record<string, unknown>; deliveryBlock: number; withinPromise: boolean }
  | { status: "refund"; ticketId: string; price: string; compensation: string; reason: string; httpStatus: number };

type Post = (url: string, body: unknown) => Promise<{ status: number; body: any }>;

export function makePost(f: typeof fetch = fetch, signal?: AbortSignal): Post {
  return async (url, body) => {
    const r = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
}

export async function buy(args: {
  gatewayUrl: string;
  listing: string;
  input: Record<string, string>;
  account: PrivateKeyAccount;
  post?: Post;
}): Promise<Bought> {
  const post = args.post ?? makePost();
  const q = await post(`${args.gatewayUrl}/quote`, { listing: args.listing, agent: args.account.address, input: args.input });
  if (q.status !== 200) throw new Error(`quote refused (${q.status}): ${JSON.stringify(q.body)}`);
  const quote = q.body;
  const td = quote.typedData;
  const signature = await args.account.signTypedData({
    domain: td.domain,
    types: td.types,
    primaryType: td.primaryType,
    message: { ...td.message, value: BigInt(td.message.value), validAfter: 0n, validBefore: BigInt(td.message.validBefore) },
  });
  const c = await post(`${args.gatewayUrl}/call`, { ticketId: quote.ticketId, signature });
  if (c.status === 200) {
    return { status: "answered", ticketId: quote.ticketId, price: quote.price, answer: c.body.response, deliveryBlock: c.body.deliveryBlock, withinPromise: c.body.withinPromise };
  }
  const price = BigInt(quote.price);
  return {
    status: "refund",
    ticketId: quote.ticketId,
    price: quote.price,
    compensation: ((price * BigInt(quote.compensationBps)) / 10_000n).toString(),
    reason: c.body.error ?? `gateway returned ${c.status}`,
    httpStatus: c.status,
  };
}
