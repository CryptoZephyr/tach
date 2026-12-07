import { getAddress, isAddress, parseAbi, verifyMessage, type Address, type Hex, type PublicClient } from "viem";
import type { InputRule, ListingRegistry, ListingSpec } from "./listings.ts";
import { checkSellerUrl } from "./sellers.ts";
import type { Store } from "./store.ts";

/// Self-serve onboarding. A seller who made a listing through the Tach factory asks the gateway to serve it. The seller
/// signs the exact request with the wallet that owns the listing on chain, the gateway checks that wallet, that the
/// factory made the listing and that the listing names this gateway, and then adds it. Nothing here asks the gateway
/// operator to trust the seller. The answer checks are the generic ones (every named field present), so a registered
/// listing can promise less than a built-in one, and the listing page says so.

export const MAX_REGISTERED = 50;
const ID = /^[a-z][a-z0-9-]{2,23}$/;
const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const RESERVED = new Set(["atlas", "lumen", "fx", "brief"]);

export type RegistrationRequest = {
  listing: string;
  id: string;
  description: string;
  sellerUrl: string;
  inputRules: InputRule[];
  responseFields: string[];
  timeoutMs: number;
  signature: string;
};

/// The exact text the seller signs. The browser builds the same string, so both sides agree byte for byte.
export function registrationMessage(chainId: number, r: Omit<RegistrationRequest, "signature">): string {
  const rules = r.inputRules.map((x) => (x.kind === "text" ? { field: x.field, kind: x.kind, maxLength: x.maxLength } : { field: x.field, kind: x.kind }));
  return [
    "Register this listing with the Tach gateway",
    JSON.stringify({
      chainId,
      listing: r.listing.toLowerCase(),
      id: r.id,
      description: r.description,
      sellerUrl: r.sellerUrl,
      inputRules: rules,
      responseFields: r.responseFields,
      timeoutMs: r.timeoutMs,
    }),
  ].join("\n");
}

const FACTORY_ABI = parseAbi(["function listingsOf(address seller) view returns (address[])"]);
const LISTING_ABI = parseAbi([
  "function seller() view returns (address)",
  "function gateway() view returns (address)",
]);

export type RegisterDeps = {
  registry: ListingRegistry;
  store: Store;
  publicClient: PublicClient;
  chainId: number;
  factory: Address | undefined;
  relayer: Address;
  /// Overridable so tests need no network.
  urlCheck?: (url: string) => Promise<string | null>;
};

export type RegisterResult = { status: number; body: Record<string, unknown> };
const fail = (status: number, error: string): RegisterResult => ({ status, body: { error } });

/// Checks the shape of a request and returns a clean spec, or a reason.
export function parseRegistration(p: unknown): { ok: true; req: RegistrationRequest } | { ok: false; error: string } {
  if (typeof p !== "object" || p === null) return { ok: false, error: "body must be a JSON object" };
  const b = p as Record<string, unknown>;
  if (typeof b.listing !== "string" || !isAddress(b.listing)) return { ok: false, error: "listing must be an address" };
  if (typeof b.id !== "string" || !ID.test(b.id)) return { ok: false, error: "id must be 3 to 24 characters: lowercase letters, digits and hyphens, starting with a letter" };
  if (RESERVED.has(b.id)) return { ok: false, error: "that id belongs to a built-in listing" };
  if (typeof b.description !== "string" || b.description.trim().length < 5 || b.description.length > 200) return { ok: false, error: "description must be 5 to 200 characters" };
  if (typeof b.sellerUrl !== "string") return { ok: false, error: "sellerUrl is required" };
  const timeoutMs = typeof b.timeoutMs === "number" ? b.timeoutMs : 8000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 20000) return { ok: false, error: "timeoutMs must be a whole number from 1000 to 20000" };
  if (!Array.isArray(b.inputRules) || b.inputRules.length < 1 || b.inputRules.length > 5) return { ok: false, error: "inputRules must list 1 to 5 fields" };
  const rules: InputRule[] = [];
  const seen = new Set<string>();
  for (const raw of b.inputRules) {
    const x = raw as Record<string, unknown>;
    if (typeof x !== "object" || x === null || typeof x.field !== "string" || !FIELD.test(x.field)) return { ok: false, error: "every input field needs a simple name" };
    if (seen.has(x.field)) return { ok: false, error: `input field ${x.field} is listed twice` };
    seen.add(x.field);
    if (x.kind === "txHash" || x.kind === "pair") rules.push({ field: x.field, kind: x.kind });
    else if (x.kind === "text") {
      const n = x.maxLength;
      if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 2000) return { ok: false, error: "a text field needs maxLength from 1 to 2000" };
      rules.push({ field: x.field, kind: "text", maxLength: n });
    } else return { ok: false, error: "input kind must be txHash, pair or text" };
  }
  if (!Array.isArray(b.responseFields) || b.responseFields.length < 1 || b.responseFields.length > 10) return { ok: false, error: "responseFields must list 1 to 10 fields" };
  const fields: string[] = [];
  for (const f of b.responseFields) {
    if (typeof f !== "string" || !FIELD.test(f)) return { ok: false, error: "every response field needs a simple name" };
    if (fields.includes(f)) return { ok: false, error: `response field ${f} is listed twice` };
    fields.push(f);
  }
  if (typeof b.signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(b.signature)) return { ok: false, error: "signature must be a 65-byte hex signature" };
  return {
    ok: true,
    req: { listing: getAddress(b.listing), id: b.id, description: b.description.trim(), sellerUrl: b.sellerUrl, inputRules: rules, responseFields: fields, timeoutMs, signature: b.signature },
  };
}

export async function register(deps: RegisterDeps, payload: unknown): Promise<RegisterResult> {
  const parsed = parseRegistration(payload);
  if (!parsed.ok) return fail(400, parsed.error);
  const r = parsed.req;
  if (!deps.factory) return fail(503, "registration is off: this gateway has no factory configured");

  const urlProblem = await (deps.urlCheck ?? checkSellerUrl)(r.sellerUrl);
  if (urlProblem) return fail(400, urlProblem);

  const listing = r.listing as Address;
  let seller: Address, gateway: Address;
  try {
    [seller, gateway] = await Promise.all([
      deps.publicClient.readContract({ address: listing, abi: LISTING_ABI, functionName: "seller" }),
      deps.publicClient.readContract({ address: listing, abi: LISTING_ABI, functionName: "gateway" }),
    ]);
  } catch {
    return fail(400, "that address is not a Tach listing");
  }
  if (gateway.toLowerCase() !== deps.relayer.toLowerCase()) return fail(400, `the listing names ${gateway} as its gateway, not this one (${deps.relayer})`);

  const made = (await deps.publicClient.readContract({ address: deps.factory, abi: FACTORY_ABI, functionName: "listingsOf", args: [seller] }).catch(() => [])) as Address[];
  if (!made.some((a) => a.toLowerCase() === listing.toLowerCase())) return fail(400, "that listing was not made by the Tach factory");

  const ok = await verifyMessage({ address: seller, message: registrationMessage(deps.chainId, r), signature: r.signature as Hex }).catch(() => false);
  if (!ok) return fail(401, `the signature must come from the listing's seller wallet, ${seller}`);

  const spec: ListingSpec = {
    id: r.id,
    address: listing,
    description: r.description,
    inputRules: r.inputRules,
    responseFields: r.responseFields,
    sellerUrl: r.sellerUrl,
    sellerTimeoutMs: r.timeoutMs,
    registered: true,
  };
  const existing = Object.values(deps.registry).find((s) => s.address.toLowerCase() === listing.toLowerCase());
  if (existing && !existing.registered) return fail(409, "that listing is already served as a built-in listing");
  const idOwner = deps.registry[r.id];
  if (idOwner && idOwner.address.toLowerCase() !== listing.toLowerCase()) return fail(409, "that id is taken");
  if (!existing && Object.values(deps.registry).filter((s) => s.registered).length >= MAX_REGISTERED) return fail(429, "the gateway is serving as many registered listings as it accepts");

  if (existing) delete deps.registry[existing.id];
  await deps.store.db
    .prepare(
      `INSERT INTO registered_listings (listing_address, id, seller, spec_json, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (listing_address) DO UPDATE SET id = excluded.id, seller = excluded.seller, spec_json = excluded.spec_json`,
    )
    .run(listing.toLowerCase(), spec.id, seller.toLowerCase(), JSON.stringify(spec), Date.now());
  deps.registry[spec.id] = spec;
  return { status: 200, body: { ok: true, id: spec.id, listing, seller, replaced: Boolean(existing) } };
}

/// Called once at boot. Adds every stored registration to the live registry, skipping ids that collide with a built-in.
export async function loadRegistered(store: Store, registry: ListingRegistry): Promise<number> {
  const rows = await store.db.prepare("SELECT spec_json FROM registered_listings").all();
  let n = 0;
  for (const row of rows) {
    const spec = JSON.parse(String(row.spec_json)) as ListingSpec;
    if (registry[spec.id] && !registry[spec.id]!.registered) continue;
    registry[spec.id] = { ...spec, registered: true };
    n++;
  }
  return n;
}
