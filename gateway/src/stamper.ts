import type { Address, Hex } from "viem";
import type { ChainClients } from "./chain.ts";
import { LISTING_ABI, sendAndWait } from "./chain.ts";
import { buildTree } from "./merkle.ts";
import type { Store } from "./store.ts";

export type StampKind = "request" | "delivery";

export type Proof = { root: Hex; block: number; proof: Hex[] };

export type StamperDeps = {
  store: Store;
  chain: ChainClients;
  /// Extra signatures over each root, for example ECDSA plus ML-DSA-65.
  signRoot?: (root: Hex) => Promise<Record<string, string>>;
  /// Optional check run before anchoring. Returning false blocks the anchor, so a bad batch never reaches the chain.
  verifyBatch?: (root: Hex, signatures: Record<string, string>) => Promise<boolean>;
};

/// Batches leaves per listing and kind. At most one anchor per block per listing and kind.
export class Stamper {
  private timer: ReturnType<typeof setInterval> | undefined;
  private inFlight = new Set<string>();
  private lastAnchored = new Map<string, number>();

  constructor(private readonly deps: StamperDeps) {}

  async enqueue(listing: Address, kind: StampKind, ticketId: Hex, leaf: Hex) {
    await this.deps.store.db.prepare("INSERT INTO pending_leaves (listing_address, kind, ticket_id, leaf) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING").run(listing, kind, ticketId, leaf);
  }

  start(intervalMs = 250) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.flush().catch((e) => console.error("stamp flush failed:", e.message));
    }, intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  /// Anchors every pending batch. Safe to call repeatedly; a restart picks up whatever is still pending.
  async flush(): Promise<void> {
    const groups = (await this.deps.store.db
      .prepare("SELECT DISTINCT listing_address AS listing, kind FROM pending_leaves")
      .all()) as { listing: Address; kind: StampKind }[];
    // Each listing and kind anchors on its own, so a request anchor waiting for its receipt
    // never delays a delivery anchor. A group still in flight is skipped until it finishes.
    const runs = groups.flatMap((g) => {
      const key = `${g.listing}:${g.kind}`;
      if (this.inFlight.has(key)) return [];
      this.inFlight.add(key);
      return [this.anchorGroup(g.listing, g.kind).finally(() => this.inFlight.delete(key))];
    });
    const results = await Promise.allSettled(runs);
    const failed = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    if (failed) throw failed.reason;
  }

  private async anchorGroup(listing: Address, kind: StampKind) {
    const rows = (await this.deps.store.db
      .prepare("SELECT ticket_id AS \"ticketId\", leaf FROM pending_leaves WHERE listing_address = ? AND kind = ? ORDER BY ticket_id, leaf")
      .all(listing, kind)) as { ticketId: Hex; leaf: Hex }[];
    if (rows.length === 0) return;

    const { chain } = this.deps;
    const head = Number(await chain.publicClient.getBlockNumber({ cacheTime: 0 }));
    const key = `${listing}:${kind}`;
    // One anchor per block per listing and kind. The next pending batch waits for the next block.
    if (this.lastAnchored.get(key) === head) return;

    const tree = buildTree(rows.map((r) => r.leaf));
    const onChainAt =
      kind === "request"
        ? await chain.publicClient.readContract({ address: listing, abi: LISTING_ABI, functionName: "requestRootAt", args: [tree.root] })
        : await chain.publicClient.readContract({ address: listing, abi: LISTING_ABI, functionName: "deliveryRootAt", args: [tree.root] });

    let block: number;
    let anchorTx: string | null = null;
    let signatures: Record<string, string> | null = null;
    if (onChainAt !== 0n) {
      // Already anchored by an earlier attempt that died before we saved it.
      block = Number(onChainAt);
    } else {
      signatures = this.deps.signRoot ? await this.deps.signRoot(tree.root) : null;
      if (signatures && this.deps.verifyBatch && !(await this.deps.verifyBatch(tree.root, signatures))) {
        throw new Error(`batch ${tree.root} failed the signature check, not anchored`);
      }
      const { hash, receipt } = await sendAndWait(chain, {
        address: listing,
        abi: LISTING_ABI,
        functionName: kind === "request" ? "anchorRequests" : "anchorDeliveries",
        args: [tree.root],
      });
      block = Number(receipt.blockNumber);
      anchorTx = hash;
    }
    this.lastAnchored.set(key, block);

    const { db } = this.deps.store;
    await db.exec("BEGIN");
    try {
      await db.prepare(
        "INSERT INTO batches (listing_address, kind, root, leaves_json, anchor_tx, anchored_block, signatures_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
      ).run(listing, kind, tree.root, JSON.stringify(rows.map((r) => r.leaf)), anchorTx, block, signatures ? JSON.stringify(signatures) : null, Date.now());
      for (const [i, r] of rows.entries()) {
        if (kind === "request") {
          await db.prepare(
            "UPDATE tickets SET request_root = ?, request_block = ?, request_proof = ?, stage = CASE WHEN stage = 'bought' THEN 'request_stamped' ELSE stage END WHERE ticket_id = ?",
          ).run(tree.root, block, JSON.stringify(tree.proofs[i]), r.ticketId);
        } else {
          await db.prepare(
            "UPDATE tickets SET delivery_root = ?, delivery_block = ?, delivery_proof = ?, stage = 'delivered' WHERE ticket_id = ?",
          ).run(tree.root, block, JSON.stringify(tree.proofs[i]), r.ticketId);
        }
        await db.prepare("DELETE FROM pending_leaves WHERE kind = ? AND ticket_id = ?").run(kind, r.ticketId);
      }
      await db.exec("COMMIT");
    } catch (e) {
      await db.exec("ROLLBACK");
      throw e;
    }
  }

  /// Resolves once the ticket's leaf has been anchored, or null on timeout.
  async waitFor(ticketId: Hex, kind: StampKind, timeoutMs: number): Promise<Proof | null> {
    const deadline = Date.now() + timeoutMs;
    const col = kind;
    while (Date.now() < deadline) {
      const row = (await this.deps.store.db
        .prepare(`SELECT ${col}_root AS root, ${col}_block AS block, ${col}_proof AS proof FROM tickets WHERE ticket_id = ?`)
        .get(ticketId)) as { root: Hex | null; block: number | null; proof: string | null } | undefined;
      if (row?.root && row.block !== null && row.proof) {
        return { root: row.root, block: row.block, proof: JSON.parse(row.proof) as Hex[] };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  }
}
