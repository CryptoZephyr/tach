import type { Address, Hex } from "viem";
import type { ListingRegistry } from "./listings.ts";
import type { ChainContext } from "./quote.ts";

export type Config = {
  port: number;
  rpcUrl: string;
  chain: ChainContext;
  registry: ListingRegistry;
  factory: Address | undefined; // the Tach factory whose listings may register themselves
  gatewayKey: Hex | undefined; // stamps and relays; required to run the stamper, optional for quote-only use
  dbPath: string;
  rateLimitPerMinute: number;
  mldsaSeed: Hex | undefined;
  stamperEnabled: boolean;
  stampWaitMs: number;
  onchainMldsaCheck: boolean;
  mldsaVerifier: Address;
};

const DEFAULT_TOKEN = "0x456569838f1d43009A91ebA4263147Afd7233483" as Address;

function addr(name: string, v: string | undefined): Address | undefined {
  if (!v) return undefined;
  if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error(`${name} must be a 20-byte address`);
  return v as Address;
}

/// The gateway key stamps roots and relays buys and refunds. It cannot move buyer funds, but a dishonest gateway
/// could stamp a false delivery, so the stamp log is public and the key is held by the platform.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const registry: ListingRegistry = {};
  const atlas = addr("ATLAS_LISTING", env.ATLAS_LISTING);
  const lumen = addr("LUMEN_LISTING", env.LUMEN_LISTING);
  const fx = addr("FX_LISTING", env.FX_LISTING);
  const brief = addr("BRIEF_LISTING", env.BRIEF_LISTING);
  if (atlas) {
    registry.atlas = {
      id: "atlas",
      address: atlas,
      description: "Aevum transaction lookup, checked against the chain",
      inputRules: [{ field: "txHash", kind: "txHash" }],
      responseFields: ["hash", "status", "block", "from", "to"],
      chainCheck: "tx",
      sellerUrl: env.ATLAS_SELLER_URL ?? "http://127.0.0.1:8801/answer",
      sellerTimeoutMs: Number(env.ATLAS_SELLER_TIMEOUT_MS ?? 8000),
    };
  }
  if (lumen) {
    registry.lumen = {
      id: "lumen",
      address: lumen,
      description: "Model reply via SERV. Timing and fields are guaranteed, answer quality is not",
      inputRules: [{ field: "prompt", kind: "text", maxLength: 2000 }],
      responseFields: ["reply"],
      sellerUrl: env.LUMEN_SELLER_URL ?? "http://127.0.0.1:8802/answer",
      sellerTimeoutMs: Number(env.LUMEN_SELLER_TIMEOUT_MS ?? 20000),
    };
  }
  if (fx) {
    registry.fx = {
      id: "fx",
      address: fx,
      description: "ECB reference exchange rate via Frankfurter. Timing and fields are guaranteed, the rate is not checked against the chain",
      inputRules: [{ field: "pair", kind: "pair" }],
      responseFields: ["base", "quote", "rate", "date"],
      sellerUrl: env.FX_SELLER_URL ?? "http://127.0.0.1:8803/answer",
      sellerTimeoutMs: Number(env.FX_SELLER_TIMEOUT_MS ?? 8000),
    };
  }
  if (brief) {
    registry.brief = {
      id: "brief",
      address: brief,
      description: "A written exchange-rate brief from an agent that buys the rate through Tach. If its own supplier is late, Brief is paid back and you are refunded",
      inputRules: [{ field: "pair", kind: "pair" }],
      responseFields: ["pair", "rate", "date", "brief", "upstreamTicket"],
      sellerUrl: env.BRIEF_SELLER_URL ?? "http://127.0.0.1:8834/answer",
      // Brief runs a whole Tach purchase before it answers, so it gets longer than the single-hop sellers.
      sellerTimeoutMs: Number(env.BRIEF_SELLER_TIMEOUT_MS ?? 28000),
    };
  }
  return {
    port: Number(env.PORT ?? 8787),
    rpcUrl: env.RPC_URL ?? "https://rpc-test.qday.info",
    chain: {
      chainId: Number(env.CHAIN_ID ?? 44005),
      token: addr("TOKEN", env.TOKEN) ?? DEFAULT_TOKEN,
      tokenName: "tUSD8",
      tokenVersion: "2",
    },
    registry,
    factory: addr("FACTORY", env.FACTORY),
    gatewayKey: env.GATEWAY_PRIVATE_KEY ? (env.GATEWAY_PRIVATE_KEY as Hex) : undefined,
    dbPath: env.DB_PATH ?? "./gateway.db",
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE ?? 30),
    mldsaSeed: env.GATEWAY_MLDSA_SEED ? (env.GATEWAY_MLDSA_SEED as Hex) : undefined,
    stamperEnabled: env.STAMPER !== "off",
    stampWaitMs: Number(env.STAMP_WAIT_MS ?? 15000),
    onchainMldsaCheck: env.ONCHAIN_MLDSA_CHECK === "1",
    mldsaVerifier: addr("MLDSA_VERIFIER", env.MLDSA_VERIFIER) ?? ("0x09e07f66a47e7f265e547a0958cb3a6f80f15704" as Address),
  };
}
