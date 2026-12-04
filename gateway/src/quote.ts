import { randomBytes } from "node:crypto";
import { encodeAbiParameters, keccak256, isAddress, type Address, type Hex } from "viem";
import type { ListingSpec } from "./listings.ts";

export const MAX_UINT256 = (1n << 256n) - 1n;
export const QUOTE_TTL_SECONDS = 300;

export type Validation =
  | { ok: true; value: Record<string, string> }
  | { ok: false; errors: string[] };

const TX_HASH = /^0x[0-9a-fA-F]{64}$/;

/// Checks the request input against the listing's rules. Runs before payment, so bad input costs the agent nothing.
export function validateInput(spec: ListingSpec, input: unknown): Validation {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ok: false, errors: ["input must be an object"] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const value: Record<string, string> = {};
  const known = new Set(spec.inputRules.map((r) => r.field));

  for (const key of Object.keys(raw)) {
    if (!known.has(key)) errors.push(`unknown field: ${key}`);
  }

  for (const rule of spec.inputRules) {
    const v = raw[rule.field];
    if (typeof v !== "string") {
      errors.push(`${rule.field} is required and must be a string`);
      continue;
    }
    if (rule.kind === "txHash") {
      if (!TX_HASH.test(v)) errors.push(`${rule.field} must be a 32-byte hex transaction hash`);
      else value[rule.field] = v.toLowerCase();
    } else if (rule.kind === "pair") {
      if (!/^[A-Z]{3}\/[A-Z]{3}$/.test(v)) errors.push(`${rule.field} must look like USD/EUR`);
      else value[rule.field] = v;
    } else {
      const trimmed = v.trim();
      if (trimmed.length === 0) errors.push(`${rule.field} must not be empty`);
      else if (trimmed.length > rule.maxLength) errors.push(`${rule.field} is longer than ${rule.maxLength} characters`);
      else value[rule.field] = trimmed;
    }
  }

  return errors.length ? { ok: false, errors } : { ok: true, value };
}

/// Reads the listing's terms from the chain. The quote never trusts a price from the request.
export type ListingTerms = {
  price: bigint;
  promiseBlocks: bigint;
  ticketLifetime: bigint;
  compensationBps: bigint; // 10000 = compensation equal to the price
  paused: boolean;
  /// The listing's witness key. If a seller rotates it away from this gateway, the gateway refuses to sell.
  gateway?: Address;
};

export type ChainContext = {
  chainId: number;
  token: Address;
  tokenName: string;
  tokenVersion: string;
  /// The relayer wallet that pays gas for buys and refunds, with the running gas total from sendAndWait.
  relayer?: { address: Address; gasSpent: { wei: bigint } };
};

export function purchaseNonce(listing: Address, ticketId: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "address" }, { type: "bytes32" }], [listing, ticketId]));
}

/// The EIP-712 message the agent signs. The token verifies it and pulls the price into the listing's escrow.
export function buildTypedData(args: {
  chain: ChainContext;
  listing: Address;
  agent: Address;
  price: bigint;
  ticketId: Hex;
}) {
  return {
    domain: {
      name: args.chain.tokenName,
      version: args.chain.tokenVersion,
      chainId: args.chain.chainId,
      verifyingContract: args.chain.token,
    },
    types: {
      ReceiveWithAuthorization: [
        { name: "from", type: "address" },
        { name: "to", type: "address" },
        { name: "value", type: "uint256" },
        { name: "validAfter", type: "uint256" },
        { name: "validBefore", type: "uint256" },
        { name: "nonce", type: "bytes32" },
      ],
    },
    primaryType: "ReceiveWithAuthorization" as const,
    message: {
      from: args.agent,
      to: args.listing,
      value: args.price.toString(),
      validAfter: "0",
      validBefore: MAX_UINT256.toString(),
      nonce: purchaseNonce(args.listing, args.ticketId),
    },
  };
}

export type Quote = {
  ticketId: Hex;
  listing: string;
  listingAddress: Address;
  price: string;
  promiseBlocks: string;
  ticketLifetime: string;
  compensationBps: string;
  expiresAt: number;
  input: Record<string, string>;
  typedData: ReturnType<typeof buildTypedData>;
};

export function newTicketId(): Hex {
  return `0x${randomBytes(32).toString("hex")}` as Hex;
}

export function buildQuote(args: {
  spec: ListingSpec;
  input: Record<string, string>;
  agent: Address;
  terms: ListingTerms;
  chain: ChainContext;
  now: number;
  ticketId?: Hex;
}): Quote {
  const ticketId = args.ticketId ?? newTicketId();
  return {
    ticketId,
    listing: args.spec.id,
    listingAddress: args.spec.address,
    price: args.terms.price.toString(),
    promiseBlocks: args.terms.promiseBlocks.toString(),
    ticketLifetime: args.terms.ticketLifetime.toString(),
    compensationBps: args.terms.compensationBps.toString(),
    expiresAt: args.now + QUOTE_TTL_SECONDS,
    input: args.input,
    typedData: buildTypedData({
      chain: args.chain,
      listing: args.spec.address,
      agent: args.agent,
      price: args.terms.price,
      ticketId,
    }),
  };
}

export function isAgentAddress(v: unknown): v is Address {
  return typeof v === "string" && isAddress(v, { strict: false });
}
