// Phase 3 end to end on a local anvil fork: Atlas and Lumen seller processes, the collect bot, the gateway, the SDK
// and the payment-support agent. Only anvil dev keys are used, and the owner account is impersonated on the fork only.
// Run: npx tsx test/phase3.ts   (needs --hardfork shanghai, see test/integration.ts)
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { makeChainClients, LISTING_ABI, sendAndWait } from "../src/chain.ts";
import { ask } from "../../agent/src/sdk.ts";

const FORK_PORT = 8549;
const RPC = `http://127.0.0.1:${FORK_PORT}`;
const CHAIN_ID = 44005;
const GW_PORT = 8821;
const ATLAS_PORT = 8831;
const LUMEN_PORT = 8832;
const FX_PORT = 8833;
const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483" as Address;
const FACTORY = "0x9fF69E75CE02389d25337cc97D49acc15b982ce3" as Address;
const OWNER = "0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0" as Address; // impersonated on the fork only, to fund the test seller
const ATLAS_TX = "0x3a60d4b6da9e6ccb4535ebdcfcd45199e5a4ad0e00fb3eff48d69da7962e6181" as Hex;

// Anvil's published dev keys, used only on the local fork: 1 gateway, 2 agent, 3 seller.
const GATEWAY_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const AGENT_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as Hex;
const SELLER_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" as Hex;

const chain = defineChain({ id: CHAIN_ID, name: "aevum-fork", nativeCurrency: { name: "n", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
type AnyRead = { readContract(p: Record<string, unknown>): Promise<any> };
const rd = pub as unknown as AnyRead;

const FACTORY_ABI = parseAbi([
  "function createListing((address gateway, uint64 promiseBlocks, uint64 ticketLifetime, uint64 collectWindow, uint96 price, uint16 compensationBps, uint16 feeBps) p) returns (address)",
  "function allListings() view returns (address[])",
]);
const TOKEN_ABI = parseAbi(["function transfer(address to, uint256 value) returns (bool)", "function approve(address spender, uint256 value) returns (bool)", "function balanceOf(address) view returns (uint256)"]);
const CG_ABI = parseAbi(["function addBond(uint256 amount)"]);

async function rpc(method: string, params: unknown[] = []) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: unknown; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

async function waitUp(url: string, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`not reachable: ${url}`);
}

async function startFork(): Promise<ChildProcess> {
  const proc = spawn("/opt/data/.foundry/bin/anvil", ["--fork-url", "https://rpc-test.qday.info", "--hardfork", "shanghai", "--chain-id", String(CHAIN_ID), "--port", String(FORK_PORT), "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 80; i++) {
    try {
      await pub.getChainId();
      await rd.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: "allListings" });
      return proc;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  proc.kill();
  throw new Error("anvil did not start");
}

function node(script: string, env: Record<string, string>, cwd: string, label: string): ChildProcess {
  const p = spawn("node_modules/.bin/tsx", [script], { cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
  p.stdout?.on("data", (d) => process.stdout.write(`[${label}] ${d}`));
  p.stderr?.on("data", (d) => process.stderr.write(`[${label}] ${d}`));
  return p;
}

type Row = { case: string; expected: string; actual: string; pass: boolean };
const rows: Row[] = [];
const record = (c: string, expected: string, actual: string) => rows.push({ case: c, expected, actual, pass: expected === actual });

async function setFault(port: number, mode: string) {
  await fetch(`http://127.0.0.1:${port}/__fault`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode }) });
}

async function main() {
  const procs: ChildProcess[] = [];
  const fork = await startFork();
  procs.push(fork);
  let failed = false;
  try {
    const seller = privateKeyToAccount(SELLER_KEY);
    const gateway = privateKeyToAccount(GATEWAY_KEY).address;
    const agent = privateKeyToAccount(AGENT_KEY);
    const gw = makeChainClients({ rpcUrl: RPC, chainId: CHAIN_ID, gatewayKey: GATEWAY_KEY });

    // Fund the seller on the fork from the owner account, then create two listings from the seller.
    await rpc("anvil_impersonateAccount", [OWNER]);
    await rpc("anvil_setBalance", [OWNER, "0x56BC75E2D63100000"]);
    const ownerW = createWalletClient({ chain, transport: http(RPC), account: OWNER });
    const sellerW = createWalletClient({ chain, transport: http(RPC), account: seller });
    const send = async (w: typeof sellerW | typeof ownerW, args: Record<string, unknown>) => {
      const h = await (w as any).writeContract(args);
      const r = await pub.waitForTransactionReceipt({ hash: h });
      assert.equal(r.status, "success");
    };
    await send(ownerW, { address: TUSD8, abi: TOKEN_ABI, functionName: "transfer", args: [seller.address, 2_500_000n] });
    await send(ownerW, { address: TUSD8, abi: TOKEN_ABI, functionName: "transfer", args: [agent.address, 2_000_000n] });
    for (const [promise, price] of [[8n, 1000n], [15n, 2000n]] as const) {
      await send(sellerW, { address: FACTORY, abi: FACTORY_ABI, functionName: "createListing", args: [{ gateway, promiseBlocks: promise, ticketLifetime: 30n, collectWindow: 30n, price, compensationBps: 10_000, feeBps: 300 }] });
    }
    const all = (await rd.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: "allListings" })) as Address[];
    const atlasAddr = all[all.length - 2];
    const lumenAddr = all[all.length - 1];
    for (const l of [atlasAddr, lumenAddr]) {
      await send(sellerW, { address: TUSD8, abi: TOKEN_ABI, functionName: "approve", args: [l, 10_000_000n] });
      await send(sellerW, { address: l, abi: CG_ABI, functionName: "addBond", args: [1_000_000n] });
    }
    // Third listing: FX, 0.005 tUSD8 per call, promise 10 blocks, half-size bond (funding is tight on the fork).
    await send(sellerW, { address: FACTORY, abi: FACTORY_ABI, functionName: "createListing", args: [{ gateway, promiseBlocks: 10n, ticketLifetime: 30n, collectWindow: 30n, price: 5000n, compensationBps: 10_000, feeBps: 300 }] });
    const all2 = (await rd.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: "allListings" })) as Address[];
    const fxAddr = all2[all2.length - 1];
    await send(sellerW, { address: TUSD8, abi: TOKEN_ABI, functionName: "approve", args: [fxAddr, 10_000_000n] });
    await send(sellerW, { address: fxAddr, abi: CG_ABI, functionName: "addBond", args: [500_000n] });

    // Sellers, collect bot and gateway, all as separate processes.
    for (const f of ["/tmp/tach-p3.db"]) rmSync(f, { force: true });
    const sellerEnv = { RPC_URL: RPC, CHAIN_ID: String(CHAIN_ID), ALLOW_FAULT_CONTROL: "1" };
    procs.push(node("src/atlas.ts", { ...sellerEnv, PORT: String(ATLAS_PORT), FAULT: "honest" }, "../sellers", "atlas"));
    procs.push(node("src/lumen.ts", { ...sellerEnv, PORT: String(LUMEN_PORT), FAULT: "honest", LUMEN_LIVE: "0" }, "../sellers", "lumen"));
    procs.push(node("src/fx.ts", { ...sellerEnv, PORT: String(FX_PORT), FAULT: "honest", SLOW_MS: "0" }, "../sellers", "fx"));
    procs.push(
      node("src/collect-bot.ts", { RPC_URL: RPC, CHAIN_ID: String(CHAIN_ID), GATEWAY_URL: `http://127.0.0.1:${GW_PORT}`, SELLER_PRIVATE_KEY: SELLER_KEY, POLL_MS: "300", LISTINGS: "atlas,lumen,fx" }, "../sellers", "bot"),
    );
    procs.push(
      node("src/server.ts", {
        PORT: String(GW_PORT), DB_PATH: "/tmp/tach-p3.db", STAMPER: "on", STAMP_WAIT_MS: "15000", RPC_URL: RPC, CHAIN_ID: String(CHAIN_ID),
        RATE_LIMIT_PER_MINUTE: "500", GATEWAY_PRIVATE_KEY: GATEWAY_KEY, ATLAS_LISTING: atlasAddr, LUMEN_LISTING: lumenAddr,
        ATLAS_SELLER_URL: `http://127.0.0.1:${ATLAS_PORT}/answer`, LUMEN_SELLER_URL: `http://127.0.0.1:${LUMEN_PORT}/answer`,
        FX_LISTING: fxAddr, FX_SELLER_URL: `http://127.0.0.1:${FX_PORT}/answer`,
      }, "../gateway", "gateway"),
    );
    await waitUp(`http://127.0.0.1:${GW_PORT}/health`);
    await new Promise((r) => setTimeout(r, 1500)); // let the bot start polling

    const gwUrl = `http://127.0.0.1:${GW_PORT}`;
    const bal = async (a: Address) => (await rd.readContract({ address: TUSD8, abi: TOKEN_ABI, functionName: "balanceOf", args: [a] })) as bigint;
    const state = async (listing: Address, id: Hex) => Number((await rd.readContract({ address: listing, abi: LISTING_ABI, functionName: "tickets", args: [id] }))[4]);
    const waitState = async (listing: Address, id: Hex, want: number) => {
      for (let i = 0; i < 120; i++) {
        if ((await state(listing, id)) === want) return true;
        await new Promise((r) => setTimeout(r, 500));
      }
      return false;
    };
    const settleAndRefund = async (listing: Address, id: Hex) => {
      const s = Number(await rd.readContract({ address: listing, abi: LISTING_ABI, functionName: "settlesAt", args: [id] }));
      const head = Number(await pub.getBlockNumber({ cacheTime: 0 }));
      if (head <= s) await rpc("anvil_mine", ["0x" + (s - head + 2).toString(16)]);
      await sendAndWait(gw, { address: listing, abi: LISTING_ABI, functionName: "refund", args: [id] });
    };
    const askAgent = (listing: "atlas" | "lumen" | "fx", input: Record<string, string>) => ask({ gatewayUrl: gwUrl, listing, input, account: agent });

    // P1: Atlas honest. The SDK returns the answer, and the collect bot collects it.
    const p1 = await askAgent("atlas", { txHash: ATLAS_TX });
    record("P1 Atlas answered via SDK", "answered", p1.status);
    if (p1.status === "answered") {
      record("P1 answer is the chain fact", "success", String((p1.answer as any).status));
      record("P1 collected by seller bot", "true", String(await waitState(atlasAddr, p1.ticketId, 2)));
    }

    // P2: Atlas slow, mines 12 blocks before answering. The gateway refuses the late stamp, so it refunds.
    await setFault(ATLAS_PORT, "slow");
    const p2 = await askAgent("atlas", { txHash: ATLAS_TX });
    record("P2 Atlas slow refunded", "refund", p2.status);
    if (p2.status === "refund") {
      await settleAndRefund(atlasAddr, p2.ticketId);
      record("P2 refund on chain", "3", String(await state(atlasAddr, p2.ticketId)));
    }
    await setFault(ATLAS_PORT, "honest");

    // P3: Atlas lies about the status. Chain check fails, refund.
    await setFault(ATLAS_PORT, "lie");
    const p3 = await askAgent("atlas", { txHash: ATLAS_TX });
    record("P3 Atlas lie refunded", "refund", p3.status);
    if (p3.status === "refund") {
      await settleAndRefund(atlasAddr, p3.ticketId);
      record("P3 refund on chain", "3", String(await state(atlasAddr, p3.ticketId)));
    }
    await setFault(ATLAS_PORT, "honest");

    // P4: Lumen drops the reply field. Format check fails, refund.
    await setFault(LUMEN_PORT, "drop");
    const p4 = await askAgent("lumen", { prompt: "did my payment go through?" });
    record("P4 Lumen drop refunded", "refund", p4.status);
    if (p4.status === "refund") {
      await settleAndRefund(lumenAddr, p4.ticketId);
      record("P4 refund on chain", "3", String(await state(lumenAddr, p4.ticketId)));
    }
    await setFault(LUMEN_PORT, "honest");

    // P5: Lumen honest, answered and collected.
    const p5 = await askAgent("lumen", { prompt: "did my payment go through?" });
    record("P5 Lumen answered via SDK", "answered", p5.status);
    if (p5.status === "answered") record("P5 collected by seller bot", "true", String(await waitState(lumenAddr, p5.ticketId, 2)));

    // F1: FX honest. The ECB rate comes back and the collect bot collects it.
    const f1 = await askAgent("fx", { pair: "USD/EUR" });
    record("F1 FX answered via SDK", "answered", f1.status);
    if (f1.status === "answered") {
      record("F1 rate is a number", "number", typeof (f1.answer as any).rate);
      record("F1 collected by seller bot", "true", String(await waitState(fxAddr, f1.ticketId, 2)));
    }

    // F2: FX drops the rate field. Format check fails, refund.
    await setFault(FX_PORT, "drop");
    const f2 = await askAgent("fx", { pair: "USD/EUR" });
    record("F2 FX drop refunded", "refund", f2.status);
    if (f2.status === "refund") {
      await settleAndRefund(fxAddr, f2.ticketId);
      record("F2 refund on chain", "3", String(await state(fxAddr, f2.ticketId)));
    }
    await setFault(FX_PORT, "honest");

    // F3: a malformed pair is refused before any payment.
    const badBefore = await bal(agent.address);
    const f3 = await fetch(`${gwUrl}/quote`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ listing: "fx", agent: agent.address, input: { pair: "usd-eur" } }) });
    record("F3 malformed pair refused", "400", String(f3.status));
    record("F3 nothing paid", "true", String((await bal(agent.address)) === badBefore));

    // P6: the payment-support agent end to end. Atlas lookup, then Lumen writes the reply.
    const { spawnSync } = await import("node:child_process");
    const demo = spawnSync("node_modules/.bin/tsx", ["src/payment-support.ts", ATLAS_TX], {
      cwd: new URL("../../agent", import.meta.url).pathname,
      env: { ...process.env, GATEWAY_URL: gwUrl, AGENT_PRIVATE_KEY: AGENT_KEY },
      encoding: "utf8",
    });
    console.log("--- payment-support output ---\n" + demo.stdout + demo.stderr + "--- end ---");
    record("P6 demo exits cleanly", "0", String(demo.status));
    record("P6 demo has both calls answered", "true", String(/atlas lookup: answered/.test(demo.stdout) && /lumen reply: answered/.test(demo.stdout)));
    record("P6 demo prints a customer reply", "true", String(/Customer reply: /.test(demo.stdout)));

  } catch (err) {
    failed = true;
    console.error("phase 3 replay aborted:", err);
  } finally {
    for (const p of procs) p.kill();
  }
  console.table(rows);
  const bad = rows.filter((r) => !r.pass);
  if (failed || bad.length) {
    console.error(`${bad.length} check(s) failed`);
    process.exit(1);
  }
  console.log(`all ${rows.length} checks passed`);
  process.exit(0);
}

void main();
