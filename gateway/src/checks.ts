import type { Address, Hex, PublicClient } from "viem";
import type { ListingSpec } from "./listings.ts";

export type CheckResult = { ok: true } | { ok: false; reasons: string[] };

/// Every check that must pass before the gateway stamps a delivery. A failed check means no stamp, so no payment.
export async function runChecks(args: {
  spec: ListingSpec;
  input: Record<string, string>;
  response: unknown;
  publicClient: PublicClient;
}): Promise<CheckResult> {
  const reasons: string[] = [];
  const r = (args.response ?? {}) as Record<string, unknown>;

  if (typeof args.response !== "object" || args.response === null || Array.isArray(args.response)) {
    return { ok: false, reasons: ["response is not an object"] };
  }
  for (const field of args.spec.responseFields) {
    const v = r[field];
    // A contract-creation transaction has no recipient, so Atlas answers with "to": null. The key must still be present.
    if (field === "to" && args.spec.chainCheck === "tx" && field in r && v === null) continue;
    if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
      reasons.push(`missing field: ${field}`);
    }
  }
  if (reasons.length) return { ok: false, reasons };

  if (args.spec.chainCheck === "tx") {
    const txHash = args.input.txHash as Hex;
    let receipt;
    try {
      receipt = await args.publicClient.getTransactionReceipt({ hash: txHash });
    } catch {
      return { ok: false, reasons: ["transaction not found on chain"] };
    }
    const lower = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : v);
    if (lower(r.hash) !== txHash) reasons.push("hash does not match the request");
    if (r.status !== receipt.status) reasons.push(`status mismatch: answer ${String(r.status)}, chain ${receipt.status}`);
    if (String(r.block) !== receipt.blockNumber.toString()) {
      reasons.push(`block mismatch: answer ${String(r.block)}, chain ${receipt.blockNumber}`);
    }
    if (lower(r.from) !== lower(receipt.from)) reasons.push("from mismatch");
    if (lower(r.to) !== lower(receipt.to ?? null)) reasons.push("to mismatch");
  }

  return reasons.length ? { ok: false, reasons } : { ok: true };
}

export type { Address };
