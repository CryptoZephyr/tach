// In-gateway settlement: collects delivered tickets for the seller and refunds tickets nobody proved in time.
// Both calls are permissionless on chain (collect pays the listing's seller, refund pays the buyer), so the gateway
// wallet only pays gas. Running here means no separate host is needed: this process is awake whenever tickets exist,
// and the free plan only sleeps it after 15 idle minutes, long after every ticket has settled.
import { parseAbi, type Address, type Hex } from "viem";
import { LISTING_ABI, sendAndWait, type ChainClients } from "./chain.ts";
import { listTickets } from "./call.ts";
import type { Store } from "./store.ts";

const COLLECT_ABI = parseAbi([
  "function collect(bytes32 ticketId, (bytes32 requestHash, bytes32 responseHash, bytes32 requestRoot, bytes32[] requestProof, bytes32 deliveryRoot, bytes32[] deliveryProof) p)",
]);

export type SettleAction = "collect" | "refund" | "skip";

/// state is the on-chain ticket state (1 open, 2 paid, 3 refunded). settlesAt is expiresAt + promise + collect window.
export function decide(a: { state: number; stage: string; head: number; settlesAt: number }): SettleAction {
  if (a.state !== 1) return "skip";
  if (a.head <= a.settlesAt) return a.stage === "delivered" ? "collect" : "skip";
  return "refund";
}

type Row = {
  ticketId: Hex;
  listing: string;
  listingAddress: Address;
  requestHash: Hex;
  responseHash: Hex;
  requestRoot: Hex;
  requestProof: Hex[] | null;
  deliveryRoot: Hex;
  deliveryProof: Hex[] | null;
};

const STAGES = ["delivered", "request_stamped", "bought"] as const;

export class Settler {
  private timer?: ReturnType<typeof setTimeout>;
  private running = false;
  private stopped = false;
  private readonly done = new Set<string>(); // tickets seen settled on chain
  private readonly inFlight = new Set<string>();
  readonly counts = { collected: 0, refunded: 0, failed: 0 };

  constructor(
    private readonly deps: { store: Store; chain: ChainClients; pollMs?: number; gasBudgetWei?: bigint; log?: (m: string) => void },
  ) {}

  start() {
    const tick = async () => {
      if (this.stopped) return;
      try {
        await this.pass();
      } catch (e) {
        this.log(`settle pass failed: ${(e as Error).message.split("\n")[0]}`);
      }
      if (!this.stopped) this.timer = setTimeout(tick, this.deps.pollMs ?? 2000);
    };
    void tick();
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }

  private log(m: string) {
    (this.deps.log ?? console.log)(m);
  }

  /// One pass over every ticket that can still be open. Safe to call concurrently: a second call returns at once.
  async pass(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const { publicClient } = this.deps.chain;
      const head = Number(await publicClient.getBlockNumber({ cacheTime: 0 }));
      const seen = new Map<string, { row: Row; stage: string }>();
      for (const stage of STAGES) {
        const r = await listTickets(this.deps.store, undefined, stage);
        for (const row of (r.body as { tickets: Row[] }).tickets) if (!seen.has(row.ticketId)) seen.set(row.ticketId, { row, stage });
      }
      for (const { row, stage } of seen.values()) {
        if (this.done.has(row.ticketId) || this.inFlight.has(row.ticketId)) continue;
        const over = this.deps.gasBudgetWei !== undefined && this.deps.chain.gasSpent.wei >= this.deps.gasBudgetWei;
        if (over) {
          this.log("settle gas budget reached, no more collects or refunds until it is raised");
          return;
        }
        const t = await publicClient.readContract({ address: row.listingAddress, abi: LISTING_ABI, functionName: "tickets", args: [row.ticketId] });
        const state = Number(t[4]);
        if (state !== 1) {
          this.done.add(row.ticketId);
          continue;
        }
        const settlesAt = Number(await publicClient.readContract({ address: row.listingAddress, abi: LISTING_ABI, functionName: "settlesAt", args: [row.ticketId] }));
        const action = decide({ state, stage, head, settlesAt });
        if (action === "skip") continue;
        this.inFlight.add(row.ticketId);
        try {
          if (action === "collect") {
            if (!row.requestProof || !row.deliveryProof) continue;
            const { hash } = await sendAndWait(this.deps.chain, {
              address: row.listingAddress,
              abi: COLLECT_ABI,
              functionName: "collect",
              args: [row.ticketId, { requestHash: row.requestHash, responseHash: row.responseHash, requestRoot: row.requestRoot, requestProof: row.requestProof, deliveryRoot: row.deliveryRoot, deliveryProof: row.deliveryProof }],
            });
            this.counts.collected++;
            this.log(`collected ${row.listing} ${row.ticketId} tx ${hash}`);
          } else {
            const { hash } = await sendAndWait(this.deps.chain, { address: row.listingAddress, abi: LISTING_ABI, functionName: "refund", args: [row.ticketId] });
            this.counts.refunded++;
            this.log(`refunded ${row.listing} ${row.ticketId} tx ${hash} (price plus compensation to the buyer)`);
          }
          this.done.add(row.ticketId);
        } catch (e) {
          this.counts.failed++;
          this.log(`${action} failed ${row.listing} ${row.ticketId}: ${(e as Error).message.split("\n")[0]}`);
        } finally {
          this.inFlight.delete(row.ticketId);
        }
      }
    } finally {
      this.running = false;
    }
  }
}
