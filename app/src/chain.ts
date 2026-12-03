import { createPublicClient, http, parseAbi, parseAbiItem, formatUnits, type Address, type Hex } from "viem";
import { aevum, GATEWAY, LISTINGS, type ListingMeta } from "./config";

export const pub = createPublicClient({ chain: aevum, transport: http() });

export const guaranteeAbi = parseAbi([
  "function price() view returns (uint96)",
  "function promiseBlocks() view returns (uint64)",
  "function ticketLifetime() view returns (uint64)",
  "function collectWindow() view returns (uint64)",
  "function compensationBps() view returns (uint16)",
  "function feeBps() view returns (uint16)",
  "function bond() view returns (uint256)",
  "function committed() view returns (uint256)",
  "function delivered() view returns (uint256)",
  "function refunded() view returns (uint256)",
  "function paused() view returns (bool)",
  "function seller() view returns (address)",
  "function gateway() view returns (address)",
  "function freeBond() view returns (uint256)",
  "function tickets(bytes32) view returns (address agent, uint96 price, uint96 compensation, uint64 expiresAt, uint8 state)",
  "function settlesAt(bytes32) view returns (uint64)",
  "function addBond(uint256 amount)",
  "function withdrawBond(uint256 amount)",
  "function setPaused(bool value)",
  "function refund(bytes32 ticketId)",
]);
export const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
  "function approve(address,uint256) returns (bool)",
]);
export const factoryAbi = parseAbi([
  "struct ListingParams { address gateway; uint64 promiseBlocks; uint64 ticketLifetime; uint64 collectWindow; uint96 price; uint16 compensationBps; uint16 feeBps; }",
  "function createListing(ListingParams p) returns (address)",
  "function listingsOf(address seller) view returns (address[])",
  "event ListingCreated(address indexed seller, address indexed listing, uint256 index)",
]);
export const vaultAbi = parseAbi([
  "function owner() view returns (address)",
  "function sessions(address) view returns (bool active, uint96 perCallCap, uint96 dailyCap, uint64 expiresAt, uint96 spentToday, uint64 day)",
  "function allowed(address,address) view returns (bool)",
  "function remainingToday(address) view returns (uint256)",
  "function deposit(uint256)",
  "function withdraw(uint256)",
  "function setSession(address agent, uint96 perCallCap, uint96 dailyCap, uint64 expiresAt)",
  "function setAllowed(address agent, address listing, bool value)",
  "function revoke(address agent)",
  "event SessionSet(address indexed agent, uint96 perCallCap, uint96 dailyCap, uint64 expiresAt)",
  "event Drawn(address indexed agent, address indexed listing, uint256 amount)",
]);

export type Terms = {
  price: bigint; promise: number; lifetime: number; collectWindow: number; compBps: number; feeBps: number;
  bond: bigint; committed: bigint; delivered: number; refunded: number; paused: boolean; seller: Address; gateway: Address;
};

export async function readTerms(address: Address): Promise<Terms> {
  const c = (fn: string) => ({ address, abi: guaranteeAbi, functionName: fn }) as any;
  const r = await pub.multicall({
    allowFailure: false,
    contracts: ["price", "promiseBlocks", "ticketLifetime", "collectWindow", "compensationBps", "feeBps", "bond", "committed", "delivered", "refunded", "paused", "seller", "gateway"].map(c),
  });
  return {
    price: r[0] as bigint, promise: Number(r[1]), lifetime: Number(r[2]), collectWindow: Number(r[3]), compBps: Number(r[4]), feeBps: Number(r[5]),
    bond: r[6] as bigint, committed: r[7] as bigint, delivered: Number(r[8]), refunded: Number(r[9]), paused: r[10] as boolean,
    seller: r[11] as Address, gateway: r[12] as Address,
  };
}

export const tusd = (v: bigint, max = 6) => {
  const s = formatUnits(v, 6);
  const [i, f = ""] = s.split(".");
  const t = f.slice(0, max).replace(/0+$/, "");
  return t ? `${i}.${t}` : i;
};
export const short = (h: string, a = 6, b = 4) => `${h.slice(0, a)}...${h.slice(-b)}`;
export const blocksToSeconds = (b: number) => Math.round(b * 1.02);

// ---- tickets ----
export type TicketView = {
  id: Hex; listing: ListingMeta["id"]; listingAddress: Address; agent: Address;
  price: bigint; compensation: bigint; state: "open" | "collected" | "refunded";
  originBlock: number; deliveredAt: number | null; promise: number; settlesAt: number; head: number; refundOpen: boolean;
};

const boughtEvt = parseAbiItem("event Bought(bytes32 indexed ticketId, address indexed agent, uint256 price, uint64 expiresAt)");

async function logsChunked(address: Address, agent: Address[] | undefined, from: bigint, to: bigint) {
  const ranges: [bigint, bigint][] = [];
  for (let s = from; s <= to; s += 1000n) ranges.push([s, s + 999n > to ? to : s + 999n]);
  const out: { id: Hex; agent: Address; block: number }[] = [];
  for (let i = 0; i < ranges.length; i += 4) {
    const parts = await Promise.all(ranges.slice(i, i + 4).map(([a, b]) =>
      pub.getLogs({ address, event: boughtEvt, args: agent ? { agent } : undefined, fromBlock: a, toBlock: b }).catch(() => [])));
    for (const p of parts) for (const l of p) out.push({ id: l.args.ticketId!, agent: l.args.agent!, block: Number(l.blockNumber) });
  }
  return out;
}

type GwTicket = { ticketId: Hex; requestBlock: number; deliveryBlock: number };
export async function gatewayDelivered(id: string): Promise<GwTicket[]> {
  try {
    const r = await fetch(`${GATEWAY}/tickets?listing=${id}&stage=delivered`);
    if (!r.ok) return [];
    return ((await r.json()) as { tickets: GwTicket[] }).tickets;
  } catch { return []; }
}

export async function loadTickets(meta: ListingMeta, opts: { agents?: Address[]; window?: number; limit?: number } = {}): Promise<TicketView[]> {
  const head = Number(await pub.getBlockNumber());
  const [terms, gw, bought] = await Promise.all([
    readTerms(meta.address),
    gatewayDelivered(meta.id),
    logsChunked(meta.address, opts.agents, BigInt(Math.max(head - (opts.window ?? 4000), 0)), BigInt(head)),
  ]);
  const gwMap = new Map(gw.map((t) => [t.ticketId.toLowerCase(), t]));
  const ids = new Map<string, { id: Hex; agent?: Address; block: number }>();
  for (const b of bought) ids.set(b.id.toLowerCase(), b);
  if (!opts.agents) for (const t of gw) if (!ids.has(t.ticketId.toLowerCase())) ids.set(t.ticketId.toLowerCase(), { id: t.ticketId, block: t.requestBlock });
  const list = [...ids.values()].sort((a, b) => b.block - a.block).slice(0, opts.limit ?? 12);
  const reads = await Promise.all(list.map(async (t) => {
    const [tk, settles] = await Promise.all([
      pub.readContract({ address: meta.address, abi: guaranteeAbi, functionName: "tickets", args: [t.id] }),
      pub.readContract({ address: meta.address, abi: guaranteeAbi, functionName: "settlesAt", args: [t.id] }).catch(() => 0n),
    ]);
    return { t, tk, settles: Number(settles) };
  }));
  return reads.filter((r) => r.tk[4] !== 0).map(({ t, tk, settles }) => {
    const g = gwMap.get(t.id.toLowerCase());
    const state = tk[4] === 2 ? "collected" : tk[4] === 3 ? "refunded" : "open";
    return {
      id: t.id, listing: meta.id, listingAddress: meta.address, agent: tk[0], price: tk[1], compensation: tk[2], state,
      originBlock: g?.requestBlock ?? t.block, deliveredAt: g ? g.deliveryBlock - g.requestBlock : null, promise: terms.promise,
      settlesAt: settles, head, refundOpen: state === "open" && head > settles,
    } as TicketView;
  });
}
export const allListingMeta = LISTINGS;
