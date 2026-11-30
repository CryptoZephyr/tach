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
  /// Optional extra signatures over each root, for example the hybrid ML-DSA signature.
  signRoot?: (root: Hex) => Promise<Record<string, string>>;
};

/// Batches leaves per listing and kind. One anchor transaction per batch, and every leaf gets its proof stored.
export class Stamper {
  private timer: ReturnType<typeof setInterval> | undefined;
  private flushing = false;

  constructor(private readonly deps: StamperDeps) {}

  enqueue(listing: Address, kind: StampKind, ticketId: Hex, leaf: Hex) {
    this.deps.store.db
      .prepare("INSERT OR IGNORE INTO pending_leaves (listing_address, kind, ticket_id, leaf) VALUES (?, ?, ?, ?)")
      .run(listing, kind, ticketId, leaf);
  }

  start(intervalMs = 500) {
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
    if (this.flushing) return;
    this.flushing = true;
    try {
      const groups = this.deps.store.db
        .prepare("SELECT DISTINCT listing_address AS listing, kind FROM pending_leaves")
        .all() as { listing: Address; kind: StampKind }[];
      for (const g of groups) await this.anchorGroup(g.listing, g.kind);
    } finally {
      this.flushing = false;
    }
  }

  private async anchorGroup(listing: Address, kind: StampKind) {
    const rows = this.deps.store.db
      .prepare("SELECT ticket_id AS ticketId, leaf FROM pending_leaves WHERE listing_address = ? AND kind = ? ORDER BY rowid")
      .all(listing, kind) as { ticketId: Hex; leaf: Hex }[];
    if (rows.length === 0) return;

    const tree = buildTree(rows.map((r) => r.leaf));
    const { chain } = this.deps;
    const onChainAt =
      kind === "request"
        ? await chain.publicClient.readContract({ address: listing, abi: LISTING_ABI, functionName: "requestRootAt", args: [tree.root] })
        : await chain.publicClient.readContract({ address: listing, abi: LISTING_ABI, functionName: "deliveryRootAt", args: [tree.root] });

    let block: number;
    let anchorTx: string | null = null;
    if (onChainAt !== 0n) {
      // Already anchored by an earlier attempt that died before we saved it.
      block = Number(onChainAt);
    } else {
      const { hash, receipt } = await sendAndWait(chain, {
        address: listing,
        abi: LISTING_ABI,
        functionName: kind === "request" ? "anchorRequests" : "anchorDeliveries",
        args: [tree.root],
      }).catch((e: Error) => {
        throw new Error(`${e.message} | target ${listing} sender ${chain.account.address}`);
      });
      block = Number(receipt.blockNumber);
      anchorTx = hash;
    }

    const signatures = this.deps.signRoot ? await this.deps.signRoot(tree.root) : null;
    const { db } = this.deps.store;
    db.exec("BEGIN");
    try {
      db.prepare(
        "INSERT OR IGNORE INTO batches (listing_address, kind, root, leaves_json, anchor_tx, anchored_block, signatures_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        listing,
        kind,
        tree.root,
        JSON.stringify(rows.map((r) => r.leaf)),
        anchorTx,
        block,
        signatures ? JSON.stringify(signatures) : null,
        Date.now(),
      );
      rows.forEach((r, i) => {
        if (kind === "request") {
          db.prepare(
            "UPDATE tickets SET request_root = ?, request_block = ?, request_proof = ?, stage = CASE WHEN stage = 'bought' THEN 'request_stamped' ELSE stage END WHERE ticket_id = ?",
          ).run(tree.root, block, JSON.stringify(tree.proofs[i]), r.ticketId);
        } else {
          db.prepare(
            "UPDATE tickets SET delivery_root = ?, delivery_block = ?, delivery_proof = ?, stage = 'delivered' WHERE ticket_id = ?",
          ).run(tree.root, block, JSON.stringify(tree.proofs[i]), r.ticketId);
        }
        db.prepare("DELETE FROM pending_leaves WHERE kind = ? AND ticket_id = ?").run(kind, r.ticketId);
      });
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }

  /// Resolves once the ticket's leaf has been anchored, or null on timeout.
  async waitFor(ticketId: Hex, kind: StampKind, timeoutMs: number): Promise<Proof | null> {
    const deadline = Date.now() + timeoutMs;
    const col = kind === "request" ? "request" : "delivery";
    while (Date.now() < deadline) {
      const row = this.deps.store.db
        .prepare(`SELECT ${col}_root AS root, ${col}_block AS block, ${col}_proof AS proof FROM tickets WHERE ticket_id = ?`)
        .get(ticketId) as { root: Hex | null; block: number | null; proof: string | null } | undefined;
      if (row?.root && row.block !== null && row.proof) {
        return { root: row.root, block: row.block, proof: JSON.parse(row.proof) as Hex[] };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    return null;
  }
}
