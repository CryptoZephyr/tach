import { concat, encodeAbiParameters, keccak256, toBytes, type Hex } from "viem";

/// Stable JSON: keys sorted at every level, so the same answer always hashes the same way.
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`)
    .join(",")}}`;
}

/// requestHash commits to what was forwarded to the seller: listing and input, not the ticket.
export function requestHash(listing: string, input: Record<string, string>): Hex {
  return keccak256(toBytes(canonicalJson({ listing, input })));
}

export function responseHash(response: unknown): Hex {
  return keccak256(toBytes(canonicalJson(response)));
}

/// Matches CallGuarantee.requestLeaf: keccak(bytes.concat(keccak(abi.encode(ticketId, requestHash)))).
export function requestLeaf(ticketId: Hex, reqHash: Hex): Hex {
  const inner = keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [ticketId, reqHash]));
  return keccak256(concat([inner]));
}

/// Matches CallGuarantee.deliveryLeaf: the same double hash over (ticketId, requestHash, responseHash).
export function deliveryLeaf(ticketId: Hex, reqHash: Hex, resHash: Hex): Hex {
  const inner = keccak256(
    encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }],
      [ticketId, reqHash, resHash],
    ),
  );
  return keccak256(concat([inner]));
}
