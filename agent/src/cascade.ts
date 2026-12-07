// Autonomous cascade run. An agent with a vault budget buys Brief calls on its own. Brief buys its input from the FX listing
// through Tach. If FX misses, FX's bond pays Brief, Brief misses its own promise, and Brief's bond pays this agent. At the end the
// agent sweeps whatever it was refunded back to the vault, and the script prints who gained and lost at every hop.
//
//   AGENT_PRIVATE_KEY=0x.. VAULT=0x.. BRIEF_WALLET=0x.. node_modules/.bin/tsx src/cascade.ts USD/EUR GBP/EUR
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ask } from "./sdk.ts";

const GATEWAY = process.env.GATEWAY_URL ?? "https://tach-gateway.onrender.com";
const RPC = process.env.RPC_URL ?? "https://rpc-test.qday.info";
const TOKEN = (process.env.TOKEN ?? "0x456569838f1d43009A91ebA4263147Afd7233483") as Address;
const BRIEF = (process.env.BRIEF_LISTING ?? "0x2baAB2f8d8B146Ffa7Dd9eF92e43B37bbEa89610") as Address;
const FX = (process.env.FX_LISTING ?? "0x5335aa5e0923e45D60eD6FB712417EEC53535fB5") as Address;
const KEY = process.env.AGENT_PRIVATE_KEY as Hex | undefined;
const VAULT = process.env.VAULT as Address | undefined;
const BRIEF_WALLET = process.env.BRIEF_WALLET as Address | undefined;
if (!KEY || !VAULT || !BRIEF_WALLET) throw new Error("AGENT_PRIVATE_KEY, VAULT and BRIEF_WALLET are required");
const pairs = process.argv.slice(2).length ? process.argv.slice(2) : ["USD/EUR"];

const chain = defineChain({ id: 44005, name: "aevum", nativeCurrency: { name: "A", symbol: "A", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
const account = privateKeyToAccount(KEY);
const wallet = createWalletClient({ account, chain, transport: http(RPC) });
const tokenAbi = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const vaultAbi = parseAbi(["function draw(address listing) returns (uint256)"]);
const listingAbi = parseAbi(["function bond() view returns (uint256)", "function tickets(bytes32) view returns (address agent, uint96 price, uint96 compensation, uint64 expiresAt, uint8 state)"]);

const bal = (a: Address) => pub.readContract({ address: TOKEN, abi: tokenAbi, functionName: "balanceOf", args: [a] });
const bond = (l: Address) => pub.readContract({ address: l, abi: listingAbi, functionName: "bond" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const money = (x: bigint) => `${x < 0n ? "-" : x > 0n ? "+" : " "}${(Number(x < 0n ? -x : x) / 1e6).toFixed(6)}`;
const send = async (h: Promise<Hex>) => { const x = await h; await pub.waitForTransactionReceipt({ hash: x }); return x; };

const snap = async () => ({ vault: await bal(VAULT), agent: await bal(account.address), brief: await bal(BRIEF_WALLET), briefBond: await bond(BRIEF), fxBond: await bond(FX) });
const before = await snap();
console.log(`agent ${account.address} starts with ${money(before.agent).trim()} tUSD8 and draws from vault ${VAULT}`);

const outer: { ticketId: Hex; ok: boolean; note: string }[] = [];
for (const pair of pairs) {
  const drawTx = await send(wallet.writeContract({ address: VAULT, abi: vaultAbi, functionName: "draw", args: [BRIEF] }));
  console.log(`\n[${pair}] drew the Brief price from the vault (${drawTx})`);
  const t0 = Date.now();
  try {
    const r = await ask({ gatewayUrl: GATEWAY, listing: "brief", input: { pair }, account });
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    if (r.status === "answered") {
      const a = r.answer as { brief: string; upstreamTicket: string };
      console.log(`[${pair}] answered in ${secs}s, delivered at block ${r.deliveryBlock}, within promise ${r.withinPromise}`);
      console.log(`         "${a.brief}"`);
      console.log(`         hop 1 (this agent buys Brief) ticket ${r.ticketId}`);
      console.log(`         hop 2 (Brief buys FX)         ticket ${a.upstreamTicket}`);
      outer.push({ ticketId: r.ticketId, ok: true, note: "answered" });
    } else {
      console.log(`[${pair}] NO ANSWER after ${secs}s: ${r.reason}`);
      console.log(`         hop 1 (this agent buys Brief) ticket ${r.ticketId}, refund plus compensation is due`);
      outer.push({ ticketId: r.ticketId, ok: false, note: r.reason });
    }
  } catch (e) {
    console.log(`[${pair}] refused before any payment: ${(e as Error).message}`);
  }
}

// Wait for every outer ticket to settle, then for Brief's own refunds to land, then sweep back to the vault.
const states = ["none", "open", "paid", "refunded"];
const settled = async () => (await Promise.all(outer.map((o) => pub.readContract({ address: BRIEF, abi: listingAbi, functionName: "tickets", args: [o.ticketId] })))).every((t) => t[4] >= 2);
const deadline = Date.now() + 300_000;
while (!(await settled()) && Date.now() < deadline) await sleep(5000);
if (outer.length) {
  const finals = await Promise.all(outer.map((o) => pub.readContract({ address: BRIEF, abi: listingAbi, functionName: "tickets", args: [o.ticketId] })));
  console.log(`\nhop 1 final states: ${finals.map((t) => states[t[4]]).join(", ")}`);
}
let last = await bal(BRIEF_WALLET);
for (let stable = 0; stable < 4 && Date.now() < deadline;) { await sleep(8000); const now = await bal(BRIEF_WALLET); stable = now === last ? stable + 1 : 0; last = now; }

const have = await bal(account.address);
if (have > 0n) {
  const tx = await send(wallet.writeContract({ address: TOKEN, abi: tokenAbi, functionName: "transfer", args: [VAULT, have] }));
  console.log(`swept ${money(have).trim()} tUSD8 back to the vault (${tx}). This is an SDK step, the listings pay the agent address.`);
}

const after = await snap();
const row = (name: string, a: bigint, b: bigint) => console.log(`${name.padEnd(26)} ${money(a)} -> ${money(b)}  change ${money(b - a)}`);
console.log("\nWho gained and lost, in tUSD8 (balances before -> after)");
row("buyer vault", before.vault, after.vault);
row("buyer agent wallet", before.agent, after.agent);
row("Brief wallet", before.brief, after.brief);
row("Brief bond (hop 1 seller)", before.briefBond, after.briefBond);
row("FX bond (hop 2 seller)", before.fxBond, after.fxBond);
