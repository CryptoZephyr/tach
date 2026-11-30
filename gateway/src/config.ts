import type { Address } from "viem";
import type { ListingRegistry } from "./listings.ts";
import type { ChainContext } from "./quote.ts";

export type Config = {
  port: number;
  rpcUrl: string;
  chain: ChainContext;
  registry: ListingRegistry;
};

const DEFAULT_TOKEN = "0x456569838f1d43009A91ebA4263147Afd7233483" as Address;

function addr(name: string, v: string | undefined): Address | undefined {
  if (!v) return undefined;
  if (!/^0x[0-9a-fA-F]{40}$/.test(v)) throw new Error(`${name} must be a 20-byte address`);
  return v as Address;
}

/// Non-secret settings only. The gateway holds no keys: it witnesses requests and deliveries and cannot move money.
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const registry: ListingRegistry = {};
  const atlas = addr("ATLAS_LISTING", env.ATLAS_LISTING);
  const lumen = addr("LUMEN_LISTING", env.LUMEN_LISTING);
  if (atlas) {
    registry.atlas = {
      id: "atlas",
      address: atlas,
      description: "Aevum transaction lookup, checked against the chain",
      inputRules: [{ field: "txHash", kind: "txHash" }],
    };
  }
  if (lumen) {
    registry.lumen = {
      id: "lumen",
      address: lumen,
      description: "Model reply via SERV. Timing and fields are guaranteed, answer quality is not",
      inputRules: [{ field: "prompt", kind: "text", maxLength: 2000 }],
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
  };
}
