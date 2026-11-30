// Six-case replay of the S24 spike through the real gateway HTTP server, on a local anvil fork of Aevum testnet.
// Two gateway processes run: A (normal) and B (stamper off, for the lost-stamp case). Sellers are local stand-ins.
// Nothing is broadcast to the live chain. Anvil's public dev keys are used for the gateway and agent on the fork,
// and the owner account is impersonated on the fork only. Run: npx tsx test/integration.ts
// The fork needs --hardfork shanghai: anvil 1.10.1 fails every eth_call on this chain without it (blob gas header).
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { rmSync } from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { makeChainClients, LISTING_ABI, sendAndWait } from "../src/chain.ts";
import { verifyRootSignatures, verifyMldsaOnChain, MLDSA_VERIFIER } from "../src/signing.ts";

const FORK_PORT = 8546;
const RPC = `http://127.0.0.1:${FORK_PORT}`;
const CHAIN_ID = 44005;
const PORT_A = 8811;
const PORT_B = 8812;
const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483" as Address;
const FACTORY = "0x9fF69E75CE02389d25337cc97D49acc15b982ce3" as Address;
const OWNER = "0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0" as Address; // impersonated on the fork only
const ATLAS_TX = "0x3a60d4b6da9e6ccb4535ebdcfcd45199e5a4ad0e00fb3eff48d69da7962e6181" as Hex; // real Aevum tx from the spike
const MLDSA_SEED = ("0x" + "07".repeat(32)) as Hex;

// Anvil's published dev keys. They are public, used only on the local fork.
const GATEWAY_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as Hex;
const AGENT_KEY = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as Hex;

const FACTORY_ABI = parseAbi([
  "function createListing((address gateway, uint64 promiseBlocks, uint64 ticketLifetime, uint64 collectWindow, uint96 price, uint16 compensationBps, uint16 feeBps) p) returns (address)",
  "function allListings() view returns (address[])",
]);
const TOKEN_ABI = parseAbi([
  "function transfer(address to, uint256 value) returns (bool)",
  "function approve(address spender, uint256 value) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
]);
const CG_ABI = parseAbi([
  "function addBond(uint256 amount)",
  "function collect(bytes32 ticketId, (bytes32 requestHash, bytes32 responseHash, bytes32 requestRoot, bytes32[] requestProof, bytes32 deliveryRoot, bytes32[] deliveryProof) p)",
  "function delivered() view returns (uint256)",
]);

const chain = defineChain({ id: CHAIN_ID, name: "aevum-fork", nativeCurrency: { name: "native", symbol: "N", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
// Typed reads are loosened here because the harness mixes several ABIs over one client.
type AnyRead = { readContract(p: Record<string, unknown>): Promise<any> };
const rd = pub as unknown as AnyRead;

async function rpc(method: string, params: unknown[] = []) {
  const r = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const j = (await r.json()) as { result?: unknown; error?: { message: string } };
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

async function waitUp(url: string, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`not reachable: ${url}`);
}

async function startFork(): Promise<ChildProcess> {
  const proc = spawn("/opt/data/.foundry/bin/anvil", ["--fork-url", "https://rpc-test.qday.info", "--hardfork", "shanghai", "--chain-id", String(CHAIN_ID), "--port", String(FORK_PORT), "--silent"], { stdio: "ignore" });
  // A fresh fork can answer chain-id before it answers contract calls, so wait for a real read.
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

function startGateway(args: { port: number; db: string; stamper: "on" | "off"; stampWaitMs: number; env: Record<string, string> }): ChildProcess {
  return spawn("node_modules/.bin/tsx", ["src/server.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    stdio: ["ignore", "ignore", "inherit"],
    env: {
      ...process.env,
      PORT: String(args.port),
      DB_PATH: args.db,
      STAMPER: args.stamper === "off" ? "off" : "on",
      STAMP_WAIT_MS: String(args.stampWaitMs),
      RPC_URL: RPC,
      CHAIN_ID: String(CHAIN_ID),
      RATE_LIMIT_PER_MINUTE: "500",
      GATEWAY_PRIVATE_KEY: GATEWAY_KEY,
      GATEWAY_MLDSA_SEED: MLDSA_SEED,
      ONCHAIN_MLDSA_CHECK: "1",
      ...args.env,
    },
  });
}

async function post(port: number, path: string, body: unknown) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
}
async function get(port: number, path: string) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`);
  return { status: r.status, body: (await r.json()) as any };
}

/// Owner writes, impersonated on the fork. Each waits for its receipt.
async function asOwner() {
  await rpc("anvil_impersonateAccount", [OWNER]);
  await rpc("anvil_setBalance", [OWNER, "0x56BC75E2D63100000"]);
  const wallet = createWalletClient({ chain, transport: http(RPC), account: OWNER });
  return {
    write: async (args: Record<string, unknown>) => {
      const hash = await (wallet as any).writeContract(args);
      const receipt = await pub.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error(`owner tx reverted: ${hash}`);
      return hash;
    },
  };
}

/// Seller stand-ins, one per listing, with a mode per case: honest, lie, omit, stall.
type Mode = "honest" | "lie" | "omit" | "stall";
const sellerMode: Record<"atlas" | "lumen", Mode> = { atlas: "honest", lumen: "honest" };

function startSellers(): Promise<{ close: () => void; atlasUrl: string; lumenUrl: string }> {
  const handler = (kind: "atlas" | "lumen") => async (req: IncomingMessage, res: ServerResponse) => {
    let body = "";
    for await (const c of req) body += c;
    const { input } = JSON.parse(body) as { input: Record<string, string> };
    const mode = sellerMode[kind];
    if (mode === "stall") await rpc("anvil_mine", ["0x14"]); // 20 blocks pass before the answer
    let answer: Record<string, unknown>;
    if (kind === "atlas") {
      const r = await pub.getTransactionReceipt({ hash: input.txHash as Hex });
      answer = { hash: r.transactionHash, status: r.status, block: Number(r.blockNumber), from: r.from, to: r.to };
      if (mode === "lie") answer.status = answer.status === "success" ? "reverted" : "success";
    } else {
      answer = { reply: "The blockchain shows your payment was successful." };
      if (mode === "omit") delete answer.reply;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(answer, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  };
  return new Promise((resolve) => {
    const a = handler("atlas");
    const l = handler("lumen");
    const server = createServer((req, res) => {
      if (req.url?.startsWith("/atlas")) return void a(req, res);
      if (req.url?.startsWith("/lumen")) return void l(req, res);
      res.writeHead(404).end();
    });
    server.listen(0, "127.0.0.1", () => {
      const port = (server.address() as { port: number }).port;
      resolve({ close: () => server.close(), atlasUrl: `http://127.0.0.1:${port}/atlas`, lumenUrl: `http://127.0.0.1:${port}/lumen` });
    });
  });
}

type Row = { case: string; expected: string; actual: string; pass: boolean };
const rows: Row[] = [];
const record = (c: string, expected: string, actual: string) => rows.push({ case: c, expected, actual, pass: expected === actual });

async function main() {
  const procs: ChildProcess[] = [];
  const sellers = await startSellers();
  const fork = await startFork();
  procs.push(fork);
  let failed = false;
  try {
    const owner = await asOwner();
    const gateway = privateKeyToAccount(GATEWAY_KEY).address;
    const agentAccount = privateKeyToAccount(AGENT_KEY);
    const agent = agentAccount.address;

    // Listings: Atlas (0.1 cent, promise 8) and Lumen (0.2 cent, promise 15). Owner is seller and fee recipient.
    const before = (await rd.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: "allListings" })) as Address[];
    for (const [promise, price] of [[8n, 1000n], [15n, 2000n]] as const) {
      await owner.write({ address: FACTORY, abi: FACTORY_ABI, functionName: "createListing", args: [{ gateway, promiseBlocks: promise, ticketLifetime: 30n, collectWindow: 30n, price, compensationBps: 10_000, feeBps: 300 }] });
    }
    const all = (await rd.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: "allListings" })) as Address[];
    assert.equal(all.length, before.length + 2, "two listings created");
    const atlasAddr = all[all.length - 2];
    const lumenAddr = all[all.length - 1];
    for (const l of [atlasAddr, lumenAddr]) {
      await owner.write({ address: TUSD8, abi: TOKEN_ABI, functionName: "approve", args: [l, 10_000_000n] });
      await owner.write({ address: l, abi: CG_ABI, functionName: "addBond", args: [1_000_000n] });
    }
    await owner.write({ address: TUSD8, abi: TOKEN_ABI, functionName: "transfer", args: [agent, 2_000_000n] });

    const env = {
      ATLAS_LISTING: atlasAddr,
      LUMEN_LISTING: lumenAddr,
      ATLAS_SELLER_URL: sellers.atlasUrl,
      LUMEN_SELLER_URL: sellers.lumenUrl,
      ATLAS_SELLER_TIMEOUT_MS: "8000",
      LUMEN_SELLER_TIMEOUT_MS: "8000",
    };
    for (const f of ["/tmp/tach-gw-A.db", "/tmp/tach-gw-B.db"]) rmSync(f, { force: true });
    const gwA = startGateway({ port: PORT_A, db: "/tmp/tach-gw-A.db", stamper: "on", stampWaitMs: 15000, env });
    const gwB = startGateway({ port: PORT_B, db: "/tmp/tach-gw-B.db", stamper: "off", stampWaitMs: 2000, env });
    procs.push(gwA, gwB);
    await waitUp(`http://127.0.0.1:${PORT_A}/health`);
    await waitUp(`http://127.0.0.1:${PORT_B}/health`);

    const balance = async (a: Address) => (await rd.readContract({ address: TUSD8, abi: TOKEN_ABI, functionName: "balanceOf", args: [a] })) as bigint;
    const ticketState = async (listing: Address, id: Hex) => Number((await rd.readContract({ address: listing, abi: LISTING_ABI, functionName: "tickets", args: [id] }))[4]);

    /// Quote, sign the EIP-712 authorization, then call. All over HTTP.
    async function runCall(port: number, listing: "atlas" | "lumen", input: Record<string, string>) {
      const q = await post(port, "/quote", { listing, agent, input });
      if (q.status !== 200) return { quote: q, call: null as null | { status: number; body: any }, id: null as Hex | null };
      const td = q.body.typedData;
      const signature = await agentAccount.signTypedData({
        domain: td.domain,
        types: td.types,
        primaryType: td.primaryType,
        message: { ...td.message, value: BigInt(td.message.value), validAfter: 0n, validBefore: BigInt(td.message.validBefore) },
      });
      const c = await post(port, "/call", { ticketId: q.body.ticketId, signature });
      return { quote: q, call: c, id: q.body.ticketId as Hex };
    }

    /// Settle the ticket, then refund through the gateway key.
    const relayRefund = async (listing: Address, id: Hex) => {
      const s = Number(await rd.readContract({ address: listing, abi: LISTING_ABI, functionName: "settlesAt", args: [id] }));
      const head = Number(await pub.getBlockNumber({ cacheTime: 0 }));
      if (head <= s) await rpc("anvil_mine", ["0x" + (s - head + 2).toString(16)]);
      const gw = makeChainClients({ rpcUrl: RPC, chainId: CHAIN_ID, gatewayKey: GATEWAY_KEY });
      await sendAndWait(gw, { address: listing, abi: LISTING_ABI, functionName: "refund", args: [id] });
    };

    /// Collect a delivered ticket as the seller, using the proof served over HTTP.
    const collect = async (port: number, listing: Address, id: Hex) => {
      const p = (await get(port, `/proof/${id}`)).body;
      await owner.write({
        address: listing, abi: CG_ABI, functionName: "collect",
        args: [id, { requestHash: p.requestHash, responseHash: p.responseHash, requestRoot: p.requestRoot, requestProof: p.requestProof, deliveryRoot: p.deliveryRoot, deliveryProof: p.deliveryProof }],
      });
    };

    const agentStart = await balance(agent);

    // A1: Atlas honest. Delivered over HTTP, then collected.
    sellerMode.atlas = "honest";
    const a1 = await runCall(PORT_A, "atlas", { txHash: ATLAS_TX });
    record("A1 Atlas honest", "delivered", a1.call?.body?.status ?? "none");
    record("A1 delivered in promise", "true", String(a1.call?.body?.withinPromise));
    if (a1.id) {
      await collect(PORT_A, atlasAddr, a1.id);
      record("A1 Atlas collected", "2", String(await ticketState(atlasAddr, a1.id)));
    }

    // A2: Lumen honest.
    sellerMode.lumen = "honest";
    const a2 = await runCall(PORT_A, "lumen", { prompt: "did my payment go through?" });
    record("A2 Lumen honest", "delivered", a2.call?.body?.status ?? "none");
    if (a2.id) {
      await collect(PORT_A, lumenAddr, a2.id);
      record("A2 Lumen collected", "2", String(await ticketState(lumenAddr, a2.id)));
    }

    // B: Atlas lies about the status. Chain check fails, no delivery stamp, refund.
    sellerMode.atlas = "lie";
    const b = await runCall(PORT_A, "atlas", { txHash: ATLAS_TX });
    record("B Atlas lies", "502", String(b.call?.status));
    record("B reason mentions status", "true", String(JSON.stringify(b.call?.body ?? {}).includes("status mismatch")));
    if (b.id) {
      await relayRefund(atlasAddr, b.id);
      record("B refunded", "3", String(await ticketState(atlasAddr, b.id)));
    }
    sellerMode.atlas = "honest";

    // C: Lumen omits the reply field. Format check fails, refund.
    sellerMode.lumen = "omit";
    const c = await runCall(PORT_A, "lumen", { prompt: "did my payment go through?" });
    record("C Lumen omits reply", "502", String(c.call?.status));
    if (c.id) {
      await relayRefund(lumenAddr, c.id);
      record("C refunded", "3", String(await ticketState(lumenAddr, c.id)));
    }
    sellerMode.lumen = "honest";

    // D: Lumen stalls 20 blocks after the request left. The gateway refuses to stamp late, refund.
    sellerMode.lumen = "stall";
    const d = await runCall(PORT_A, "lumen", { prompt: "did my payment go through?" });
    record("D Lumen stalls", "504", String(d.call?.status));
    if (d.id) {
      await relayRefund(lumenAddr, d.id);
      record("D refunded", "3", String(await ticketState(lumenAddr, d.id)));
    }
    sellerMode.lumen = "honest";

    // E: malformed transaction hash, refused before any payment.
    const balBeforeE = await balance(agent);
    const e = await post(PORT_A, "/quote", { listing: "atlas", agent, input: { txHash: "0x1234" } });
    record("E malformed hash refused", "400", String(e.status));
    record("E nothing paid", "true", String((await balance(agent)) === balBeforeE));

    // F: gateway B has its stamper off, so the request stamp never lands. The buy happens, nothing is delivered, refund.
    sellerMode.atlas = "honest";
    const f = await runCall(PORT_B, "atlas", { txHash: ATLAS_TX });
    record("F request never stamped", "502", String(f.call?.status));
    if (f.id) {
      await relayRefund(atlasAddr, f.id);
      record("F refunded", "3", String(await ticketState(atlasAddr, f.id)));
    }

    // Money: delivered prices are gone for good (A1 1000, A2 2000). Refunded calls return price + compensation.
    // Compensation comes from the seller bond (B 1000, C 2000, D 2000, F 1000). Net gain is 6000 - 3000.
    record("agent end = start - delivered prices + compensation", String(agentStart + 3000n), String(await balance(agent)));

    record("Atlas delivered count", "1", String(await rd.readContract({ address: atlasAddr, abi: CG_ABI, functionName: "delivered" })));
    record("Lumen delivered count", "1", String(await rd.readContract({ address: lumenAddr, abi: CG_ABI, functionName: "delivered" })));

    // Stamp log: every batch has both signatures, the ML-DSA-65 one verifies on the S10 verifier, and no two batches
    // of one listing and kind share an anchor block.
    const log = (await get(PORT_A, "/stamps")).body.batches as { listingAddress: Address; kind: string; root: Hex; block: number; signatures: Record<string, string> }[];
    let signedOk = 0;
    let onchainOk = 0;
    for (const bt of log) {
      if (bt.signatures && (await verifyRootSignatures(bt.root, bt.signatures, gateway))) signedOk++;
      if (bt.signatures && (await verifyMldsaOnChain(pub, MLDSA_VERIFIER, bt.root, bt.signatures))) onchainOk++;
    }
    record("batches with valid ECDSA + ML-DSA-65 signatures", String(log.length), String(signedOk));
    record("batches verified on chain by the S10 verifier", String(log.length), String(onchainOk));
    const keys = new Set(log.map((bt) => `${bt.listingAddress}:${bt.kind}:${bt.block}`));
    record("at most one batch per block per listing and kind", String(log.length), String(keys.size));
  } catch (err) {
    failed = true;
    console.error("replay aborted:", err);
  } finally {
    for (const p of procs) p.kill();
    sellers.close();
  }

  console.table(rows);
  const bad = rows.filter((r) => !r.pass);
  if (failed || bad.length) {
    console.error(`${bad.length} check(s) failed`);
    process.exit(1);
  }
  console.log(`all ${rows.length} checks passed`);
}

void main();
