import type { Hex } from "viem";

/// A ticket can be refunded once it is still open on chain and the collect window has passed.
/// state: 1 = open (bought, never collected), anything else is settled.
export function refundEligible(state: number, headBlock: number, settlesAtBlock: number): boolean {
  return state === 1 && headBlock > settlesAtBlock;
}

/// Low-balance alert fires on the crossing into "low", and again only after the balance recovers.
/// Keeps the alert from repeating on every poll while the balance stays low.
export function lowBalanceTransition(alerted: boolean, balanceWei: bigint, minWei: bigint): boolean {
  if (balanceWei >= minWei) return false;
  return !alerted;
}

/// Budget gate: refuse new relay spending once the lifetime total reaches the cap.
export function overBudget(spentWei: bigint, budgetWei: bigint): boolean {
  return budgetWei > 0n && spentWei >= budgetWei;
}

export type WatcherState = {
  gasSpentWei: string;
  lowBalanceAlerted: boolean;
  budgetExhaustedAlerted: boolean;
};

export function parseState(raw: string | undefined): WatcherState {
  if (!raw) return { gasSpentWei: "0", lowBalanceAlerted: false, budgetExhaustedAlerted: false };
  try {
    const p = JSON.parse(raw) as Partial<WatcherState>;
    return {
      gasSpentWei: typeof p.gasSpentWei === "string" && /^\d+$/.test(p.gasSpentWei) ? p.gasSpentWei : "0",
      lowBalanceAlerted: p.lowBalanceAlerted === true,
      budgetExhaustedAlerted: p.budgetExhaustedAlerted === true,
    };
  } catch {
    return { gasSpentWei: "0", lowBalanceAlerted: false, budgetExhaustedAlerted: false };
  }
}

export function ticketId(t: { ticketId: Hex }): Hex {
  return t.ticketId;
}
