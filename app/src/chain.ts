import { createPublicClient, http, parseAbi, parseAbiItem, formatUnits, type Address, type Hex } from "viem";
import { aevum, EXPLORER, GATEWAY, LISTINGS, TOKEN, type ListingMeta } from "./config";

export const pub = createPublicClient({ chain: aevum, transport: http(undefined, { batch: true }) });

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
  "function pendingGateway() view returns (address)",
  "function gatewayChangeAt() view returns (uint64)",
  "function gatewayDelay() view returns (uint64)",
  "function setGateway(address newGateway)",
  "function cancelGatewayChange()",
  "function applyGateway()",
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
  const names = ["price", "promiseBlocks", "ticketLifetime", "collectWindow", "compensationBps", "feeBps", "bond", "committed", "delivered", "refunded", "paused", "seller", "gateway"];
  const r = await Promise.all(names.map((functionName) => pub.readContract({ address, abi: guaranteeAbi, functionName } as any)));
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
/// Plain-words length of time for a count of blocks. Buyers see seconds and minutes, never blocks.
export const span = (b: number) => {
  const s = blocksToSeconds(b);
  if (s < 90) return `${s} second${s === 1 ? "" : "s"}`;
  if (s < 5400) return `${Math.round(s / 60)} minutes`;
  const h = Math.round(s / 3600);
  return `${h} hour${h === 1 ? "" : "s"}`;
};

// ---- tickets ----
export type TicketView = {
  id: Hex; listing: string; listingAddress: Address; agent: Address;
  price: bigint; compensation: bigint; state: "open" | "collected" | "refunded";
  originBlock: number; deliveredAt: number | null; promise: number; settlesAt: number; head: number; refundOpen: boolean;
};

const boughtEvt = parseAbiItem("event Bought(bytes32 indexed ticketId, address indexed agent, uint256 price, uint64 expiresAt)");

async function logsChunked(address: Address, agent: Address[] | undefined, from: bigint, to: bigint, onFail?: () => void) {
  const ranges: [bigint, bigint][] = [];
  for (let s = from; s <= to; s += 1000n) ranges.push([s, s + 999n > to ? to : s + 999n]);
  const out: { id: Hex; agent: Address; block: number }[] = [];
  for (let i = 0; i < ranges.length; i += 4) {
    const parts = await Promise.all(ranges.slice(i, i + 4).map(([a, b]) =>
      pub.getLogs({ address, event: boughtEvt, args: agent ? { agent } : undefined, fromBlock: a, toBlock: b }).catch(() => { onFail?.(); return []; })));
    for (const p of parts) for (const l of p) out.push({ id: l.args.ticketId!, agent: l.args.agent!, block: Number(l.blockNumber) });
  }
  return out;
}

type GwTicket = { ticketId: Hex; requestBlock: number; deliveryBlock: number };
export async function gatewayDelivered(id: string, onFail?: () => void): Promise<GwTicket[]> {
  try {
    const r = await fetch(`${GATEWAY}/tickets?listing=${id}&stage=delivered`);
    if (!r.ok) { onFail?.(); return []; }
    return ((await r.json()) as { tickets: GwTicket[] }).tickets;
  } catch { onFail?.(); return []; }
}

export async function loadTickets(meta: ListingMeta, opts: { agents?: Address[]; window?: number; limit?: number } = {}): Promise<TicketView[] & { partial?: boolean }> {
  let partial = false; const fail = () => { partial = true; };
  const head = Number(await pub.getBlockNumber());
  const [terms, gw, bought] = await Promise.all([
    readTerms(meta.address),
    gatewayDelivered(meta.id, fail),
    logsChunked(meta.address, opts.agents, BigInt(Math.max(head - (opts.window ?? 4000), 0)), BigInt(head), fail),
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
  const views = reads.filter((r) => r.tk[4] !== 0).map(({ t, tk, settles }) => {
    const g = gwMap.get(t.id.toLowerCase());
    const state = tk[4] === 2 ? "collected" : tk[4] === 3 ? "refunded" : "open";
    return {
      id: t.id, listing: meta.id, listingAddress: meta.address, agent: tk[0], price: tk[1], compensation: tk[2], state,
      originBlock: g?.requestBlock ?? t.block, deliveredAt: g ? g.deliveryBlock - g.requestBlock : null, promise: terms.promise,
      settlesAt: settles, head, refundOpen: state === "open" && head > settles,
    } as TicketView;
  });
  return Object.assign(views, { partial });
}
export const allListingMeta = LISTINGS;

// ---- gateway helpers ----
export async function wakeGateway() {
  // Fire and forget. The gateway wakes the sellers behind each listing, so the first real call is not refunded for a cold start.
  try { await fetch(`${GATEWAY}/warm`, { signal: AbortSignal.timeout(90_000) }); } catch { /* the page still works, the first call may be slow */ }
}
export async function listingReady(id: string): Promise<boolean> {
  // The gateway checks that the seller behind this listing is awake. A sleeping seller starts waking on the first check.
  try { const r = await fetch(`${GATEWAY}/ready?listing=${id}`, { signal: AbortSignal.timeout(15000) }); return r.ok && ((await r.json()) as { ready: boolean }).ready; } catch { return false; }
}
export async function gatewayListings(): Promise<Set<string>> {
  try {
    const r = await fetch(`${GATEWAY}/listings`);
    if (!r.ok) return new Set();
    return new Set(((await r.json()) as { listings: { address: string }[] }).listings.map((l) => l.address.toLowerCase()));
  } catch { return new Set(); }
}

// ---- vault discovery without browser storage ----
// The vault was deployed by the owner, so it sits in the wallet's own transaction history on the explorer.
export async function findVaults(owner: Address): Promise<{ vault: Address; block: number }[]> {
  const out: { vault: Address; block: number }[] = [];
  let url: string | null = `${EXPLORER}/api/v2/addresses/${owner}/transactions?filter=from`;
  for (let page = 0; url && page < 6; page++) {
    const r: Response = await fetch(url).catch(() => null as never);
    if (!r || !r.ok) break;
    const j = (await r.json()) as { items: { created_contract?: { hash: string } | null; block_number?: number; block?: number }[]; next_page_params?: Record<string, string | number> | null };
    for (const t of j.items) {
      const c = t.created_contract?.hash as Address | undefined;
      if (!c) continue;
      try {
        const [o, tok] = await Promise.all([
          pub.readContract({ address: c, abi: vaultAbi, functionName: "owner" }),
          pub.readContract({ address: c, abi: parseAbi(["function token() view returns (address)"]), functionName: "token" }),
        ]);
        if (o.toLowerCase() === owner.toLowerCase() && tok.toLowerCase() === TOKEN.toLowerCase()) out.push({ vault: c, block: Number(t.block_number ?? t.block ?? 0) });
      } catch { /* not a vault */ }
    }
    url = j.next_page_params ? `${EXPLORER}/api/v2/addresses/${owner}/transactions?filter=from&${new URLSearchParams(Object.entries(j.next_page_params).map(([k, v]) => [k, String(v)]))}` : null;
  }
  return out;
}

const sessionSetEvt = parseAbiItem("event SessionSet(address indexed agent, uint96 perCallCap, uint96 dailyCap, uint64 expiresAt)");
export async function sessionAgents(vault: Address, from: number, head: number): Promise<Address[]> {
  const start = Math.max(from, head - 30000);
  const ranges: [bigint, bigint][] = [];
  for (let s = start; s <= head; s += 1000) ranges.push([BigInt(s), BigInt(Math.min(s + 999, head))]);
  const found = new Set<Address>();
  for (let i = 0; i < ranges.length; i += 6) {
    const parts = await Promise.all(ranges.slice(i, i + 6).map(([a, b]) => pub.getLogs({ address: vault, event: sessionSetEvt, fromBlock: a, toBlock: b }).catch(() => [])));
    for (const p of parts) for (const l of p) found.add(l.args.agent as Address);
  }
  return [...found];
}

export async function ticketState(listing: Address, id: Hex): Promise<"open" | "collected" | "refunded"> {
  const t = await pub.readContract({ address: listing, abi: guaranteeAbi, functionName: "tickets", args: [id] });
  return t[4] === 2 ? "collected" : t[4] === 3 ? "refunded" : "open";
}
export async function tokenBalance(a: Address): Promise<bigint> {
  return pub.readContract({ address: TOKEN, abi: erc20Abi, functionName: "balanceOf", args: [a] });
}

export type Stats = { calls: number; onTime: number; refunded: number; volume: bigint; returned: bigint; bonds: bigint; products: number };
export async function readStats(): Promise<Stats> {
  const { LISTINGS } = await import("./config");
  const all = await Promise.all(LISTINGS.map((l) => readTerms(l.address)));
  let onTime = 0, refunded = 0, volume = 0n, returned = 0n, bonds = 0n;
  for (const t of all) {
    onTime += t.delivered; refunded += t.refunded;
    volume += BigInt(t.delivered + t.refunded) * t.price;
    returned += BigInt(t.refunded) * (t.price + (t.price * BigInt(t.compBps)) / 10_000n);
    bonds += t.bond;
  }
  return { calls: onTime + refunded, onTime, refunded, volume, returned, bonds, products: all.length };
}

// The free Render plan sleeps and can take over a minute to wake, so reads of the gateway wait that long.
const WAKE_TIMEOUT_MS = 80_000;
/// unreachable means the gateway did not answer in time, which is not the same as the faucet being switched off.
export async function faucetInfo(): Promise<{ enabled: boolean; unreachable?: boolean; amount?: bigint; claimsLeft?: number }> {
  try {
    const r = await fetch(`${GATEWAY}/faucet`, { signal: AbortSignal.timeout(WAKE_TIMEOUT_MS) });
    if (!r.ok) return { enabled: false };
    const j = (await r.json()) as { amount: string; claimsLeft: number };
    return { enabled: true, amount: BigInt(j.amount), claimsLeft: j.claimsLeft };
  } catch { return { enabled: false, unreachable: true }; }
}

export async function claimFaucet(address: string): Promise<{ ok: true; amount: bigint } | { ok: false; error: string }> {
  try {
    const r = await fetch(`${GATEWAY}/faucet`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address }), signal: AbortSignal.timeout(60000) });
    const j = (await r.json()) as { sent?: string; error?: string };
    return r.ok && j.sent ? { ok: true, amount: BigInt(j.sent) } : { ok: false, error: j.error ?? `The faucet answered ${r.status}` };
  } catch { return { ok: false, error: "Could not reach the faucet. The service may be waking up, try again in a minute." }; }
}


// ---- catalog served by the gateway, including sellers who registered themselves ----
export type GatewayListing = {
  id: string; address: Address; description: string; registered: boolean;
  inputRules: { field: string; kind: "txHash" | "pair" | "text"; maxLength?: number }[]; responseFields: string[];
};
export type Catalog = { listings: GatewayListing[]; registration: { open: boolean; factory: Address | null; gateway: Address | null } };
export async function fetchCatalog(): Promise<Catalog> {
  try {
    const r = await fetch(`${GATEWAY}/listings`, { signal: AbortSignal.timeout(WAKE_TIMEOUT_MS) });
    if (!r.ok) throw new Error(String(r.status));
    const j = (await r.json()) as Partial<Catalog>;
    return { listings: j.listings ?? [], registration: j.registration ?? { open: false, factory: null, gateway: null } };
  } catch { return { listings: [], registration: { open: false, factory: null, gateway: null } }; }
}
/// A registered listing has no hand-written copy, so the page builds it from what the seller registered.
export function metaFromGateway(g: GatewayListing): ListingMeta {
  return {
    id: g.id, name: g.id, address: g.address, line: g.description, registered: true, fields: g.inputRules,
    guarantee: ["Answer arrives within the promise", `Every promised field is present: ${g.responseFields.join(", ")}`],
    notGuaranteed: "Everything else. The gateway checks the timing and that the promised fields are there. It does not judge whether the content is right.",
    check: "On time only",
    input: g.inputRules.map((x) => x.field).join(", "),
  };
}

// ---- registration: the seller signs the exact terms with the wallet that owns the listing ----
export type RegistrationTerms = {
  listing: string; id: string; description: string; sellerUrl: string;
  inputRules: GatewayListing["inputRules"]; responseFields: string[]; timeoutMs: number;
};
/// Must match the gateway's registrationMessage byte for byte.
export function registrationMessage(chainId: number, r: RegistrationTerms): string {
  const rules = r.inputRules.map((x) => (x.kind === "text" ? { field: x.field, kind: x.kind, maxLength: x.maxLength } : { field: x.field, kind: x.kind }));
  return ["Register this listing with the Tach gateway", JSON.stringify({ chainId, listing: r.listing.toLowerCase(), id: r.id, description: r.description, sellerUrl: r.sellerUrl, inputRules: rules, responseFields: r.responseFields, timeoutMs: r.timeoutMs })].join("\n");
}
export async function postRegistration(terms: RegistrationTerms, signature: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const r = await fetch(`${GATEWAY}/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...terms, signature }) });
    const j = (await r.json()) as { error?: string };
    return r.ok ? { ok: true } : { ok: false, error: j.error ?? `The gateway refused the request (${r.status}).` };
  } catch { return { ok: false, error: "Could not reach the gateway. It may be waking up, try again in a minute." }; }
}

// ---- stamp check: the browser asks the on-chain ML-DSA verifier directly, no gateway involved ----
export const MLDSA_VERIFIER: Address = "0x09e07f66a47e7f265e547a0958cb3a6f80f15704";
const verifierAbi = parseAbi(["function verify(uint8 set, bytes publicKey, bytes message, bytes signature) view returns (bool)"]);
export type StampBatch = { listingAddress: Address; kind: string; root: Hex; block: number; anchorTx: string; signatures: Record<string, string> | null };
export async function latestStamp(): Promise<StampBatch | null> {
  try {
    const r = await fetch(`${GATEWAY}/stamps?limit=5`, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) return null;
    const rows = ((await r.json()) as { batches: StampBatch[] }).batches.filter((b) => b.signatures?.mldsa65);
    return rows[rows.length - 1] ?? null;
  } catch { return null; }
}
export async function verifyStampOnChain(b: StampBatch): Promise<boolean> {
  return pub.readContract({ address: MLDSA_VERIFIER, abi: verifierAbi, functionName: "verify", args: [1, b.signatures!.mldsa65PublicKey as Hex, b.root, b.signatures!.mldsa65 as Hex] });
}
