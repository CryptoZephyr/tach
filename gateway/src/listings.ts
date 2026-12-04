import type { Address } from "viem";

/// One rule per input field. Unknown fields are rejected before any payment is requested.
export type InputRule =
  | { field: string; kind: "txHash" }
  | { field: string; kind: "pair" } // "USD/EUR": three letters, slash, three letters
  | { field: string; kind: "text"; maxLength: number };

export type ListingSpec = {
  id: string; // short name used in API calls, for example "atlas"
  address: Address; // CallGuarantee contract for this listing
  description: string;
  inputRules: InputRule[];
  responseFields: string[]; // every field the seller answer must carry
  chainCheck?: "tx"; // the answer is checked against the chain before stamping
  sellerUrl: string; // where the gateway forwards the request
  sellerTimeoutMs: number;
  registered?: boolean; // the seller registered itself, so it is forwarded to with the safe client
};

export type ListingRegistry = Record<string, ListingSpec>;
