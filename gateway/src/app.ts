import { randomBytes } from "node:crypto";
import type { Address, Hex } from "viem";
import { getProof, handleCall, listTickets, stampLog, type CallDeps, type Reply } from "./call.ts";
import type { ListingRegistry } from "./listings.ts";
import { requestHash } from "./hashes.ts";
import { buildQuote, isAgentAddress, validateInput, type ChainContext, type ListingTerms } from "./quote.ts";
import type { RateLimiter } from "./ratelimit.ts";
import type { Store } from "./store.ts";

export type TermsReader = (listing: Address) => Promise<ListingTerms>;

export type AppDeps = {
  registry: ListingRegistry;
  chain: ChainContext;
  readTerms: TermsReader;
  store: Store;
  now?: () => number; // unix seconds
  limiter?: RateLimiter;
  call?: Omit<CallDeps, "store" | "registry" | "now">;
};

/// Pure request handling, so the HTTP layer and the tests share one code path.
export function createApp(deps: AppDeps) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));
  const limited = (key: string): Reply | null =>
    deps.limiter && !deps.limiter.allow(key) ? { status: 429, body: { error: "rate limit, slow down" } } : null;

  return {
    health(): Reply {
      return {
        status: 200,
        body: {
          ok: true,
          chainId: deps.chain.chainId,
          listings: Object.keys(deps.registry),
          relayer: deps.chain.relayer
            ? { address: deps.chain.relayer.address, gasSpentNative: deps.chain.relayer.gasSpent.wei.toString() }
            : undefined,
        },
      };
    },

    async quote(payload: unknown, clientKey = "anon"): Promise<Reply> {
      const p = (payload ?? {}) as Record<string, unknown>;
      const spec = typeof p.listing === "string" ? deps.registry[p.listing] : undefined;
      if (!spec) return { status: 404, body: { error: "unknown listing" } };
      if (!isAgentAddress(p.agent)) return { status: 400, body: { error: "agent must be an address" } };
      const rl = limited(`quote:${clientKey}`) ?? limited(`quote-agent:${String(p.agent).toLowerCase()}`);
      if (rl) return rl;

      const v = validateInput(spec, p.input);
      if (!v.ok) return { status: 400, body: { error: "invalid input", details: v.errors } };

      let terms: ListingTerms;
      try {
        terms = await deps.readTerms(spec.address);
      } catch {
        return { status: 503, body: { error: "could not read listing terms from chain" } };
      }
      if (terms.paused) return { status: 409, body: { error: "listing is paused for new buys" } };
      if (terms.gateway && deps.chain.relayer && terms.gateway.toLowerCase() !== deps.chain.relayer.address.toLowerCase()) {
        return { status: 409, body: { error: "this listing no longer names the Tach gateway as its witness, so Tach will not sell it" } };
      }

      const ticketId = `0x${randomBytes(32).toString("hex")}` as Hex;
      const quote = buildQuote({
        spec,
        input: v.value,
        agent: p.agent as Address,
        terms,
        chain: deps.chain,
        now: now(),
        ticketId,
      });
      await deps.store.db.prepare(
        `INSERT INTO tickets (ticket_id, listing, listing_address, agent, input_json, request_hash, price, promise_blocks, quote_expires_at, stage, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'quoted', ?)`,
      ).run(
        ticketId,
        spec.id,
        spec.address,
        String(p.agent).toLowerCase(),
        JSON.stringify(v.value),
        requestHash(spec.id, v.value),
        quote.price,
        Number(terms.promiseBlocks),
        quote.expiresAt,
        Date.now(),
      );
      return { status: 200, body: quote };
    },

    async call(payload: unknown, clientKey = "anon"): Promise<Reply> {
      const p = (payload ?? {}) as Record<string, unknown>;
      const rl = limited(`call:${clientKey}`);
      if (rl) return rl;
      if (!deps.call) return { status: 503, body: { error: "gateway is not configured to buy calls" } };
      return handleCall({ ...deps.call, store: deps.store, registry: deps.registry, now }, p);
    },

    async proof(ticketId: string): Promise<Reply> {
      return getProof(deps.store, ticketId);
    },

    async tickets(listing: string | undefined, stage: string): Promise<Reply> {
      return listTickets(deps.store, listing, stage);
    },

    async stamps(listing?: string, limit?: number): Promise<Reply> {
      return stampLog(deps.store, listing, limit);
    },
  };
}
