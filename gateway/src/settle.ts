// In-gateway settlement: collects delivered tickets for the seller and refunds tickets nobody proved in time.
// Both calls are permissionless on chain (collect pays the listing's seller, refund pays the buyer), so the gateway
// wallet only pays gas. Running here means no separate host is needed: this process is awake whenever tickets exist,
// and the free plan only sleeps it after 15 idle minutes, long after every ticket has settled.
import { parseAbi, parseAbiItem, type Address, type Hex } from "viem";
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

const BOUGHT = parseAbiItem("event Bought(bytes32 indexed ticketId, address indexed agent, uint256 price, uint64 expiresAt)");
const SCAN_WINDOW = 900n; // eth_getLogs is capped at 1,000 blocks
const SCAN_WINDOWS_PER_PASS = 5;

const STAGES = ["delivered", "request_stamped", "bought"] as const;

export class Settler {
  private timer?: ReturnType<typeof setTimeout>;
  private running = false;
  private scanning = false;
  private stopped = false;
  private readonly done = new Set<string>(); // tickets seen settled on chain
  private readonly inFlight = new Set<string>();
  // Tickets seen in Bought events. This catches buys the database never recorded or recorded as failed, so no buyer
  // depends on the gateway's own bookkeeping to get a refund.
  private readonly chainTickets = new Map<string, Address>();
  private scanFrom: bigint | undefined;
  readonly counts = { collected: 0, refunded: 0, failed: 0, orphansFound: 0 };

  constructor(
    private readonly deps: { store: Store; chain: ChainClients; listings?: () => Address[]; scanLookbackBlocks?: number; concurrency?: number; pollMs?: number; gasBudgetWei?: bigint; log?: (m: string) => void },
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
      // The orphan scan runs on its own, so a long catch-up after a restart never delays collecting live tickets.
      if (!this.scanning) {
        this.scanning = true;
        void this.scanOrphans(BigInt(head))
          .catch((e) => this.log(`orphan scan failed: ${(e as Error).message.split("\n")[0]}`))
          .finally(() => { this.scanning = false; });
      }
      // Settle several tickets at once. Sends are serialized by the wallet lock, but the reads and the receipt waits
      // overlap, so a burst of deliveries is collected inside its window instead of queueing behind one another.
      // Tickets closest to their deadline go first.
      const queue = [...seen.values()].filter(({ row }) => !this.done.has(row.ticketId) && !this.inFlight.has(row.ticketId));
      let budgetHit = false;
      const worker = async () => {
        for (;;) {
          const item = queue.shift();
          if (!item || budgetHit) return;
          const over = this.deps.gasBudgetWei !== undefined && this.deps.chain.gasSpent.wei >= this.deps.gasBudgetWei;
          if (over) {
            if (!budgetHit) this.log("settle gas budget reached, no more collects or refunds until it is raised");
            budgetHit = true;
            return;
          }
          await this.settleOne(item.row, item.stage, head);
        }
      };
      await Promise.all(Array.from({ length: this.deps.concurrency ?? 6 }, worker));
    } finally {
      this.running = false;
    }
  }

  private async settleOne(row: Row, stage: string, head: number): Promise<void> {
    const { publicClient } = this.deps.chain;
    if (this.done.has(row.ticketId) || this.inFlight.has(row.ticketId)) return;
    this.inFlight.add(row.ticketId);
    try {
      const t = await publicClient.readContract({ address: row.listingAddress, abi: LISTING_ABI, functionName: "tickets", args: [row.ticketId] });
      const state = Number(t[4]);
      if (state !== 1) {
        this.done.add(row.ticketId);
        return;
      }
      const settlesAt = Number(await publicClient.readContract({ address: row.listingAddress, abi: LISTING_ABI, functionName: "settlesAt", args: [row.ticketId] }));
      const action = decide({ state, stage, head, settlesAt });
      if (action === "skip") return;
      if (action === "collect") {
        if (!row.requestProof || !row.deliveryProof) return;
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
      this.log(`settle failed ${row.listing} ${row.ticketId}: ${(e as Error).message.split("\n")[0]}`);
    } finally {
      this.inFlight.delete(row.ticketId);
    }
  }

  /// Reads Bought events for every served listing and refunds any ticket that is still open after its window closed,
  /// whether or not the database knows it.
  private async scanOrphans(head: bigint): Promise<void> {
    const listings = this.deps.listings?.() ?? [];
    if (listings.length === 0) return;
    const { publicClient } = this.deps.chain;
    const lookback = BigInt(this.deps.scanLookbackBlocks ?? 20000);
    let from: bigint = this.scanFrom ?? (head > lookback ? head - lookback : 0n);
    for (let i = 0; i < SCAN_WINDOWS_PER_PASS && from <= head; i++) {
      const to: bigint = from + SCAN_WINDOW - 1n < head ? from + SCAN_WINDOW - 1n : head;
      const logs = await publicClient.getLogs({ address: listings, event: BOUGHT, fromBlock: from, toBlock: to });
      for (const l of logs) this.chainTickets.set(l.args.ticketId as string, l.address as Address);
      from = to + 1n;
    }
    this.scanFrom = from;
    const todo = [...this.chainTickets].filter(([id]) => !this.done.has(id) && !this.inFlight.has(id));
    const check = async ([ticketId, listingAddress]: [string, Address]) => {
      // Tickets the normal path is tracking are its job. Everything else, including failed and unrecorded, is ours.
      const row = (await this.deps.store.db.prepare("SELECT stage FROM tickets WHERE ticket_id = ?").get(ticketId)) as { stage?: string } | undefined;
      if (row?.stage && (STAGES as readonly string[]).includes(row.stage)) return;
      const t = await publicClient.readContract({ address: listingAddress, abi: LISTING_ABI, functionName: "tickets", args: [ticketId as Hex] });
      if (Number(t[4]) !== 1) { this.done.add(ticketId); return; }
      const settlesAt = Number(await publicClient.readContract({ address: listingAddress, abi: LISTING_ABI, functionName: "settlesAt", args: [ticketId as Hex] }));
      if (Number(head) <= settlesAt) return;
      if (this.deps.gasBudgetWei !== undefined && this.deps.chain.gasSpent.wei >= this.deps.gasBudgetWei) return;
      if (this.inFlight.has(ticketId)) return;
      this.counts.orphansFound++;
      this.inFlight.add(ticketId);
      try {
        const { hash } = await sendAndWait(this.deps.chain, { address: listingAddress, abi: LISTING_ABI, functionName: "refund", args: [ticketId as Hex] });
        this.counts.refunded++;
        this.log(`refunded orphan ${ticketId} on ${listingAddress} tx ${hash}`);
        this.done.add(ticketId);
      } catch (e) {
        this.counts.failed++;
        this.log(`orphan refund failed ${ticketId}: ${(e as Error).message.split("\n")[0]}`);
      } finally {
        this.inFlight.delete(ticketId);
      }
    };
    for (let i = 0; i < todo.length; i += 8) await Promise.all(todo.slice(i, i + 8).map(check));
  }
}
