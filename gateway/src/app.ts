import type { Address } from "viem";
import type { ListingRegistry } from "./listings.ts";
import { buildQuote, isAgentAddress, validateInput, type ChainContext, type ListingTerms } from "./quote.ts";

export type TermsReader = (listing: Address) => Promise<ListingTerms>;

export type AppDeps = {
  registry: ListingRegistry;
  chain: ChainContext;
  readTerms: TermsReader;
  now?: () => number; // unix seconds
};

export type Reply = { status: number; body: unknown };

/// Pure request handling, so the HTTP layer and the tests share one code path.
export function createApp(deps: AppDeps) {
  const now = deps.now ?? (() => Math.floor(Date.now() / 1000));

  return {
    health(): Reply {
      return {
        status: 200,
        body: { ok: true, chainId: deps.chain.chainId, listings: Object.keys(deps.registry) },
      };
    },

    async quote(payload: unknown): Promise<Reply> {
      const p = (payload ?? {}) as Record<string, unknown>;
      const spec = typeof p.listing === "string" ? deps.registry[p.listing] : undefined;
      if (!spec) return { status: 404, body: { error: "unknown listing" } };
      if (!isAgentAddress(p.agent)) return { status: 400, body: { error: "agent must be an address" } };

      const v = validateInput(spec, p.input);
      if (!v.ok) return { status: 400, body: { error: "invalid input", details: v.errors } };

      let terms: ListingTerms;
      try {
        terms = await deps.readTerms(spec.address);
      } catch {
        return { status: 503, body: { error: "could not read listing terms from chain" } };
      }
      if (terms.paused) return { status: 409, body: { error: "listing is paused for new buys" } };

      const quote = buildQuote({
        spec,
        input: v.value,
        agent: p.agent as Address,
        terms,
        chain: deps.chain,
        now: now(),
      });
      return { status: 200, body: quote };
    },
  };
}
