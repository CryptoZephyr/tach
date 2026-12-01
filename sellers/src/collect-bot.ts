// Seller collect bot. Polls the gateway for delivered tickets and calls collect() on each one still open on chain.
// Collect as soon as a delivery is stamped: the collection window is short by design.
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const GATEWAY = process.env.GATEWAY_URL ?? "http://127.0.0.1:8811";
const RPC = process.env.RPC_URL ?? "https://rpc-test.qday.info";
const KEY = process.env.SELLER_PRIVATE_KEY as Hex | undefined;
const POLL_MS = Number(process.env.POLL_MS ?? 1000);
const LISTINGS = (process.env.LISTINGS ?? "atlas,lumen").split(",").map((s) => s.trim());

if (!KEY) throw new Error("SELLER_PRIVATE_KEY is required");
const chainId = Number(process.env.CHAIN_ID ?? 44005);
const chain = defineChain({ id: chainId, name: "aevum", nativeCurrency: { name: "n", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const account = privateKeyToAccount(KEY);
const pub = createPublicClient({ chain, transport: http(RPC) });
const wallet = createWalletClient({ chain, transport: http(RPC), account });

const ABI = parseAbi([
  "function tickets(bytes32) view returns (address agent, uint96 price, uint96 compensation, uint64 expiresAt, uint8 state)",
  "function collect(bytes32 ticketId, (bytes32 requestHash, bytes32 responseHash, bytes32 requestRoot, bytes32[] requestProof, bytes32 deliveryRoot, bytes32[] deliveryProof) p)",
]);

type Ticket = {
  ticketId: Hex;
  listingAddress: Address;
  requestHash: Hex;
  responseHash: Hex;
  requestRoot: Hex;
  requestProof: Hex[];
  deliveryRoot: Hex;
  deliveryProof: Hex[];
};

// Tickets with a collect() in flight. Polling runs every second, and a pending tx is not yet visible in state,
// so without this set the bot sends a second collect for the same ticket.
const inFlight = new Set<string>();
// Once a ticket's collect window has closed, stop retrying it for the life of this process.
const expired = new Set<string>();

async function pollOnce(): Promise<number> {
  let collected = 0;
  const head = await pub.getBlockNumber({ cacheTime: 0 });
  for (const listing of LISTINGS) {
    const r = await fetch(`${GATEWAY}/tickets?listing=${listing}&stage=delivered`);
    if (!r.ok) throw new Error(`gateway returned ${r.status}`);
    const { tickets } = (await r.json()) as { tickets: Ticket[] };
    for (const t of tickets) {
      if (inFlight.has(t.ticketId) || expired.has(t.ticketId)) continue;
      const ticket = await pub.readContract({ address: t.listingAddress, abi: ABI, functionName: "tickets", args: [t.ticketId] });
      const state = Number(ticket[4]);
      const expiresAt = Number(ticket[3]);
      if (state !== 1) continue; // already collected or refunded
      if (head > expiresAt) {
        expired.add(t.ticketId);
        console.log(`skipped ${listing} ${t.ticketId}: collect window closed at block ${expiresAt}`);
        continue;
      }
      inFlight.add(t.ticketId);
      try {
        const hash = await wallet.writeContract({
          address: t.listingAddress,
          abi: ABI,
          functionName: "collect",
          args: [t.ticketId, { requestHash: t.requestHash, responseHash: t.responseHash, requestRoot: t.requestRoot, requestProof: t.requestProof, deliveryRoot: t.deliveryRoot, deliveryProof: t.deliveryProof }],
          account,
          chain,
        });
        await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
        console.log(`collected ${listing} ${t.ticketId} tx ${hash}`);
        collected++;
      } catch (e) {
        console.error(`collect failed ${listing} ${t.ticketId}: ${(e as Error).message.split("\n")[0]}`);
      } finally {
        inFlight.delete(t.ticketId);
      }
    }
  }
  return collected;
}

console.log(`collect bot for ${account.address} on ${LISTINGS.join(",")}, polling every ${POLL_MS} ms`);
if (process.argv.includes("--once")) {
  try {
    const collected = await pollOnce();
    console.log(`one poll complete, collected ${collected}`);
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
    // Wait after each poll finishes, so a slow RPC cannot cause overlapping polls.
    await new Promise((r) => setTimeout(r, Math.max(0, POLL_MS - (Date.now() - started))));
  }
}
void run();
