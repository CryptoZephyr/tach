import type { Address } from "viem";

/// One rule per input field. Unknown fields are rejected before any payment is requested.
export type InputRule =
  | { field: string; kind: "txHash" }
  | { field: string; kind: "text"; maxLength: number };

export type ListingSpec = {
  id: string; // short name used in API calls, for example "atlas"
  address: Address; // CallGuarantee contract for this listing
  description: string;
  inputRules: InputRule[];
};

export type ListingRegistry = Record<string, ListingSpec>;
