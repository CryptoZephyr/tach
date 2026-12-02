// Tach watcher: refunds open tickets whose collect window has passed, and watches the relayer's budget.
// Refund is permissionless by design: anyone can call refund() for a ticket past its settle deadline.
// The relayer wallet pays the gas. Its key comes from the environment, never from a file.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, formatEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { lowBalanceTransition, overBudget, parseState, refundEligible, type WatcherState } from "./logic.ts";

const GATEWAY = process.env.GATEWAY_URL ?? "https://tach-gateway.onrender.com";
const RPC = process.env.RPC_URL ?? "https://rpc-test.qday.info";
const KEY = process.env.SELLER_PRIVATE_KEY as Hex | undefined;
const POLL_MS = Number(process.env.POLL_MS ?? 3000);
const LISTINGS = (process.env.LISTINGS ?? "atlas,fx").split(",").map((s) => s.trim());
const MIN_BALANCE = BigInt(process.env.RELAYER_MIN_BALANCE_NATIVE ?? "50000000000000000"); // 0.05 native
const BUDGET = BigInt(process.env.RELAYER_GAS_BUDGET_NATIVE ?? "500000000000000000"); // 0.5 native lifetime
const STATE_FILE = process.env.WATCHER_STATE_FILE ?? "/opt/data/tach-collect/watcher-state.json";
const ALERT_FILE = process.env.WATCHER_ALERT_FILE ?? "/opt/data/tach-collect/relayer-alert.txt";
const STAGES = ["bought", "request_stamped", "delivered"] as const;

if (!KEY) throw new Error("SELLER_PRIVATE_KEY is required (the relayer wallet key)");
const chainId = Number(process.env.CHAIN_ID ?? 44005);
const chain = defineChain({ id: chainId, name: "aevum", nativeCurrency: { name: "n", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const account = privateKeyToAccount(KEY);
const pub = createPublicClient({ chain, transport: http(RPC) });
const wallet = createWalletClient({ chain, transport: http(RPC), account });

const LISTING_ABI = parseAbi([
  "function tickets(bytes32) view returns (address agent, uint96 price, uint96 compensation, uint64 expiresAt, uint8 state)",
  "function settlesAt(bytes32) view returns (uint64)",
  "function refund(bytes32 ticketId)",
]);

type Ticket = { ticketId: Hex; listingAddress: Address };

const inFlight = new Set<string>();
let state: WatcherState = parseState(existsSync(STATE_FILE) ? readFileSync(STATE_FILE, "utf8") : undefined);

function saveState() {
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function raiseAlert(message: string) {
  console.error(`ALERT ${message}`);
  writeFileSync(ALERT_FILE, `${new Date().toISOString()} ${message}\n`, { flag: "a" });
}

async function pollOnce(): Promise<number> {
  let refunded = 0;
  const head = Number(await pub.getBlockNumber({ cacheTime: 0 }));

  // Relayer health: low-balance alert fires on the crossing into low, budget gate blocks new refunds.
  const balance = await pub.getBalance({ address: account.address });
  if (lowBalanceTransition(state.lowBalanceAlerted, balance, MIN_BALANCE)) {
    state.lowBalanceAlerted = true;
    saveState();
    raiseAlert(`relayer ${account.address} balance low: ${formatEther(balance)} native (min ${formatEther(MIN_BALANCE)})`);
  } else if (state.lowBalanceAlerted && balance >= MIN_BALANCE) {
    state.lowBalanceAlerted = false;
    saveState();
    console.log(`relayer balance recovered: ${formatEther(balance)} native`);
  }
  const budgetBlocked = overBudget(BigInt(state.gasSpentWei), BUDGET);
  if (budgetBlocked && !state.budgetExhaustedAlerted) {
    state.budgetExhaustedAlerted = true;
    saveState();
    raiseAlert(`relayer gas budget exhausted: ${formatEther(BigInt(state.gasSpentWei))} of ${formatEther(BUDGET)} native spent; no more refunds until the budget is raised`);
  }

  // Tickets the gateway knows about, across every stage that can still be open on chain.
  const seen = new Map<string, Ticket>();
  for (const stage of STAGES) {
    const r = await fetch(`${GATEWAY}/tickets?stage=${stage}`);
    if (!r.ok) throw new Error(`gateway returned ${r.status} for stage=${stage}`);
    const body = (await r.json()) as { tickets: Ticket[] };
    for (const t of body.tickets ?? []) if (!seen.has(t.ticketId)) seen.set(t.ticketId, t);
  }

  for (const t of seen.values()) {
    if (inFlight.has(t.ticketId)) continue;
    if (budgetBlocked) break;
    const onChain = await pub.readContract({ address: t.listingAddress, abi: LISTING_ABI, functionName: "tickets", args: [t.ticketId] });
    const ticketState = Number(onChain[4]);
    if (ticketState !== 1) continue; // already collected or refunded
    const deadline = Number(await pub.readContract({ address: t.listingAddress, abi: LISTING_ABI, functionName: "settlesAt", args: [t.ticketId] }));
    if (!refundEligible(ticketState, head, deadline)) continue;

    inFlight.add(t.ticketId);
    try {
      const hash = await wallet.writeContract({ address: t.listingAddress, abi: LISTING_ABI, functionName: "refund", args: [t.ticketId], account, chain });
      const receipt = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
      if (receipt.status !== "success") throw new Error(`refund tx reverted: ${hash}`);
      state.gasSpentWei = (BigInt(state.gasSpentWei) + receipt.gasUsed * receipt.effectiveGasPrice).toString();
      saveState();
      console.log(`refunded ${t.ticketId} tx ${hash} (agent got price + compensation from the bond)`);
      refunded++;
    } catch (e) {
      console.error(`refund failed ${t.ticketId}: ${(e as Error).message.split("\n")[0]}`);
    } finally {
      inFlight.delete(t.ticketId);
    }
  }
  return refunded;
}

console.log(`watcher for relayer ${account.address} on ${LISTINGS.join(",")}, polling every ${POLL_MS} ms`);
if (process.argv.includes("--once")) {
  try {
    const refunded = await pollOnce();
    console.log(`one pass complete, refunded ${refunded}`);
    process.exit(0);
  } catch (e) {
    console.error("poll failed:", (e as Error).message);
    process.exit(1);
  }
}

async function run() {
  for (;;) {
    const started = Date.now();
    try {
      await pollOnce();
    } catch (e) {
      console.error("poll failed:", (e as Error).message);
    }
    // Wait after each pass finishes, so a slow RPC cannot cause overlapping passes.
    await new Promise((r) => setTimeout(r, Math.max(0, POLL_MS - (Date.now() - started))));
  }
}
void run();
