import { parseSignature, type Address, type Hex } from "viem";
import { LISTING_ABI, sendAndWait, type ChainClients } from "./chain.ts";
import { runChecks } from "./checks.ts";
import { deliveryLeaf, requestLeaf, responseHash } from "./hashes.ts";
import type { ListingRegistry } from "./listings.ts";
import { MAX_UINT256 } from "./quote.ts";
import type { Stamper } from "./stamper.ts";
import type { Store } from "./store.ts";
import { callSeller, callSellerSafe, type SellerReply } from "./sellers.ts";

export type Reply = { status: number; body: unknown };

export type CallDeps = {
  store: Store;
  stamper: Stamper;
  chain: ChainClients;
  registry: ListingRegistry;
  now: () => number;
  seller?: (url: string, body: unknown, timeoutMs: number) => Promise<SellerReply>;
  stampWaitMs?: number;
  deliveryWaitMs?: number;
};

type TicketRow = {
  ticket_id: Hex;
  listing: string;
  listing_address: Address;
  agent: Address;
  input_json: string;
  request_hash: Hex;
  price: string;
  promise_blocks: number;
  quote_expires_at: number;
  stage: string;
};

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

async function setStage(store: Store, ticketId: Hex, stage: string, failure: string | null) {
  await store.db.prepare("UPDATE tickets SET stage = ?, failure = ? WHERE ticket_id = ?").run(stage, failure, ticketId);
}

/// Buys the call on chain, stamps the request, forwards to the seller, checks the answer, then stamps the delivery.
export async function handleCall(deps: CallDeps, payload: unknown): Promise<Reply> {
  const p = (payload ?? {}) as Record<string, unknown>;
  if (typeof p.ticketId !== "string" || !HEX32.test(p.ticketId)) return { status: 400, body: { error: "ticketId must be bytes32" } };
  if (typeof p.signature !== "string") return { status: 400, body: { error: "signature is required" } };
  const ticketId = p.ticketId as Hex;

  const row = (await deps.store.db.prepare("SELECT * FROM tickets WHERE ticket_id = ?").get(ticketId)) as
    | (TicketRow & { failure?: string })
  if (!row) return { status: 404, body: { error: "unknown ticket, request a quote first" } };
  if (row.stage !== "quoted") return { status: 409, body: { error: `ticket already ${row.stage}` } };
  if (deps.now() > row.quote_expires_at) return { status: 410, body: { error: "quote expired" } };

  const spec = deps.registry[row.listing];
  if (!spec) return { status: 404, body: { error: "listing no longer offered" } };

  let sig;
  try {
    sig = parseSignature(p.signature as Hex);
  } catch {
    return { status: 400, body: { error: "signature is not valid hex" } };
  }
  const v = sig.v !== undefined ? Number(sig.v) : 27 + (sig.yParity ?? 0);

  // The witness key can be rotated by the seller. If it is no longer this gateway, nothing is bought.
  try {
    const witness = await deps.chain.publicClient.readContract({ address: row.listing_address, abi: LISTING_ABI, functionName: "gateway" });
    if (witness.toLowerCase() !== deps.chain.account.address.toLowerCase()) {
      await setStage(deps.store, ticketId, "failed", "listing witness is not this gateway");
      return { status: 409, body: { error: "this listing no longer names the Tach gateway as its witness, nothing was charged" } };
    }
  } catch { /* a read failure falls through to the buy, which fails safely on chain if anything is wrong */ }

  // Buy: the token pulls the price into escrow. Nothing is forwarded until this lands.
  try {
    await sendAndWait(deps.chain, {
      address: row.listing_address,
      abi: LISTING_ABI,
      functionName: "buy",
      args: [ticketId, row.agent, 0n, MAX_UINT256, v, sig.r, sig.s],
    });
  } catch (e) {
    await setStage(deps.store, ticketId, "failed", `buy failed: ${(e as Error).message}`);
    return { status: 502, body: { error: "buy failed on chain, nothing was charged" } };
  }
  const onChain = await deps.chain.publicClient.readContract({
    address: row.listing_address,
    abi: LISTING_ABI,
    functionName: "tickets",
    args: [ticketId],
  });
  const expiresAt = Number(onChain[3]); // tickets(): agent, price, compensation, expiresAt, state
  await deps.store.db
    .prepare("UPDATE tickets SET stage = 'bought', expires_block = ? WHERE ticket_id = ?")
    .run(expiresAt, ticketId);

  // Stamp the request. Forward to the seller while the stamp is in flight, so the stamp does not eat the promise.
  const reqLeaf = requestLeaf(ticketId, row.request_hash);
  await deps.stamper.enqueue(row.listing_address, "request", ticketId, reqLeaf);
  const input = JSON.parse(row.input_json) as Record<string, string>;
  const seller = deps.seller ?? (spec.registered ? callSellerSafe : callSeller);
  // The buyer's promise starts when the request leaves the gateway, not when its stamp lands.
  const forwardBlock = Number(await deps.chain.publicClient.getBlockNumber({ cacheTime: 0 }));
  const [reqProof, answer] = await Promise.all([
    deps.stamper.waitFor(ticketId, "request", deps.stampWaitMs ?? 15_000),
    seller(spec.sellerUrl, { ticketId, input }, spec.sellerTimeoutMs),
  ]);
  if (!reqProof) {
    await setStage(deps.store, ticketId, "bought", "request was not stamped, refund is due after settlement");
    return { status: 502, body: { error: "request could not be stamped, refund is due after settlement" } };
  }

  if (answer.kind !== "ok" || answer.status >= 300) {
    const why = answer.kind === "ok" ? `seller status ${answer.status}` : answer.kind;
    await setStage(deps.store, ticketId, "request_stamped", `seller did not deliver (${why}), refund is due after settlement`);
    return { status: 502, body: { error: "seller did not deliver, refund is due after settlement", reason: why } };
  }

  const checks = await runChecks({ spec, input, response: answer.body, publicClient: deps.chain.publicClient });
  const resHash = responseHash(answer.body);
  await deps.store.db
    .prepare("UPDATE tickets SET response_json = ?, response_hash = ? WHERE ticket_id = ?")
    .run(JSON.stringify(answer.body), resHash, ticketId);
  if (!checks.ok) {
    await setStage(deps.store, ticketId, "request_stamped", `checks failed: ${checks.reasons.join("; ")}`);
    return { status: 502, body: { error: "answer failed checks, no delivery stamped", reasons: checks.reasons } };
  }

  // A delivery stamped past the promise can never be collected, so do not stamp it.
  const head = Number(await deps.chain.publicClient.getBlockNumber({ cacheTime: 0 }));
  const late = head + 1 - forwardBlock > row.promise_blocks || head + 1 - reqProof.block > row.promise_blocks;
  if (late) {
    await setStage(deps.store, ticketId, "request_stamped", `answer arrived after the promise (forwarded at ${forwardBlock}, head ${head}), refund is due`);
    return { status: 504, body: { error: "answer arrived after the promise, no delivery stamped", forwardBlock, head } };
  }

  await deps.stamper.enqueue(row.listing_address, "delivery", ticketId, deliveryLeaf(ticketId, row.request_hash, resHash));
  const delProof = await deps.stamper.waitFor(ticketId, "delivery", deps.deliveryWaitMs ?? 15_000);
  if (!delProof) return { status: 504, body: { error: "delivery stamp not confirmed yet, poll GET /proof" } };

  return {
    status: 200,
    body: {
      ticketId,
      listing: row.listing,
      status: "delivered",
      response: answer.body,
      requestBlock: reqProof.block,
      deliveryBlock: delProof.block,
      promiseBlocks: row.promise_blocks,
      withinPromise: delProof.block - reqProof.block <= row.promise_blocks,
      proofUrl: `/proof/${ticketId}`,
    },
  };
}

/// Everything the seller needs to call collect(): roots, block numbers, the request hash and the proofs.
export async function getProof(store: Store, ticketId: string): Promise<Reply> {
  if (!HEX32.test(ticketId)) return { status: 400, body: { error: "ticketId must be bytes32" } };
  const r = (await store.db.prepare("SELECT * FROM tickets WHERE ticket_id = ?").get(ticketId)) as Record<string, unknown> | undefined;
  if (!r) return { status: 404, body: { error: "unknown ticket" } };
  if (!r.request_root) return { status: 404, body: { error: "no request stamp yet", stage: r.stage } };
  return {
    status: 200,
    body: {
      ticketId,
      listing: r.listing,
      listingAddress: r.listing_address,
      stage: r.stage,
      requestHash: r.request_hash,
      responseHash: r.response_hash,
      requestRoot: r.request_root,
      requestBlock: r.request_block,
      requestProof: JSON.parse(r.request_proof as string),
      deliveryRoot: r.delivery_root,
      deliveryBlock: r.delivery_block,
      deliveryProof: r.delivery_proof ? JSON.parse(r.delivery_proof as string) : null,
      failure: r.failure,
    },
  };
}

/// Public stamp log: every anchored root with its block, transaction, leaves and any extra signatures.
export async function stampLog(store: Store, listing?: string, limit?: number): Promise<Reply> {
  // With a limit, return only the newest batches, still oldest first.
  const order = limit ? "ORDER BY id DESC LIMIT " + Math.min(Math.max(Math.floor(limit), 1), 200) : "ORDER BY id";
  let rows = listing
    ? (await store.db.prepare(`SELECT * FROM batches WHERE listing_address = ? ${order}`).all(listing))
    : (await store.db.prepare(`SELECT * FROM batches ${order}`).all());
  if (limit) rows = rows.reverse();
  return {
    status: 200,
    body: {
      batches: rows.map((b) => {
        const r = b as Record<string, unknown>;
        return {
          listingAddress: r.listing_address,
          kind: r.kind,
          root: r.root,
          block: r.anchored_block,
          anchorTx: r.anchor_tx,
          leaves: JSON.parse(r.leaves_json as string),
          signatures: r.signatures_json ? JSON.parse(r.signatures_json as string) : null,
        };
      }),
    },
  };
}

/// Tickets at a given stage with their proofs, so a seller bot can collect without scanning the chain.
export async function listTickets(store: Store, listing: string | undefined, stage: string): Promise<Reply> {
  const rows = listing
    ? (await store.db.prepare("SELECT * FROM tickets WHERE listing = ? AND stage = ? ORDER BY created_at").all(listing, stage))
    : (await store.db.prepare("SELECT * FROM tickets WHERE stage = ? ORDER BY created_at").all(stage));
  return {
    status: 200,
    body: {
      tickets: rows.map((x) => {
        const r = x as Record<string, unknown>;
        return {
          ticketId: r.ticket_id,
          listing: r.listing,
          listingAddress: r.listing_address,
          requestHash: r.request_hash,
          responseHash: r.response_hash,
          requestRoot: r.request_root,
          requestBlock: r.request_block,
          requestProof: r.request_proof ? JSON.parse(r.request_proof as string) : null,
          deliveryRoot: r.delivery_root,
          deliveryBlock: r.delivery_block,
          deliveryProof: r.delivery_proof ? JSON.parse(r.delivery_proof as string) : null,
        };
      }),
    },
  };
}

