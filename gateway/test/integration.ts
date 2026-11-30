// Six-case replay of the S24 spike, on a local anvil fork of Aevum testnet.
// Nothing here is broadcast to the live chain. Anvil's well-known dev keys are used for the gateway and agent,
// and the owner account is impersonated on the fork only. Run: npx tsx test/integration.ts
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createApp } from "../src/app.ts";
import { makeChainClients, LISTING_ABI } from "../src/chain.ts";
import { Stamper } from "../src/stamper.ts";
import { makeRootSigner, verifyRootSignatures } from "../src/signing.ts";
import { Store } from "../src/store.ts";
import type { ListingRegistry, ListingSpec } from "../src/listings.ts";
import type { ListingTerms } from "../src/quote.ts";

const FORK_PORT = 8546;
const RPC = `http://127.0.0.1:${FORK_PORT}`;
const CHAIN_ID = 44005;
const TUSD8 = "0x456569838f1d43009A91ebA4263147Afd7233483" as Address;
const FACTORY = "0x9fF69E75CE02389d25337cc97D49acc15b982ce3" as Address;
const OWNER = "0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0" as Address; // Tommy, impersonated on the fork only
const ATLAS_TX = "0x3a60d4b6da9e6ccb4535ebdcfcd45199e5a4ad0e00fb3eff48d69da7962e6181" as Hex; // real Aevum tx from the spike

// Anvil's published dev keys. They are public, used here only on the local fork.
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
  "function refunded() view returns (uint256)",
  "function feesPaid() view returns (uint256)",
  "function bond() view returns (uint256)",
  "function committed() view returns (uint256)",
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

async function startFork(): Promise<ChildProcess> {
  const proc = spawn("/opt/data/.foundry/bin/anvil", ["--fork-url", "https://rpc-test.qday.info", "--chain-id", String(CHAIN_ID), "--port", String(FORK_PORT), "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    try {
      await pub.getChainId();
      return proc;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  proc.kill();
  throw new Error("anvil did not start");
}

/// Sends as the owner by impersonating it on the fork.
async function asOwner() {
  await rpc("anvil_impersonateAccount", [OWNER]);
  await rpc("anvil_setBalance", [OWNER, "0x56BC75E2D63100000"]);
  const wallet = createWalletClient({ chain, transport: http(RPC), account: OWNER });
  // Every owner write waits for its receipt, so later reads see its effect.
  return {
    writeContract: async (args: Record<string, unknown>) => {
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

function startSellers(): Promise<{ server: Server; atlasUrl: string; lumenUrl: string }> {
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
      resolve({ server, atlasUrl: `http://127.0.0.1:${port}/atlas`, lumenUrl: `http://127.0.0.1:${port}/lumen` });
    });
  });
}

type Row = { case: string; expected: string; actual: string; pass: boolean };
const rows: Row[] = [];
const record = (c: string, expected: string, actual: string) => rows.push({ case: c, expected, actual, pass: expected === actual });

async function main() {
  const fork = await startFork();
  let failed = false;
  try {
    const owner = await asOwner();
    const gateway = privateKeyToAccount(GATEWAY_KEY).address;
    const agentAccount = privateKeyToAccount(AGENT_KEY);
    const agent = agentAccount.address;

    // Listings: Atlas (0.1 cent, promise 8) and Lumen (0.2 cent, promise 15), as in the spike. Owner is seller and fee recipient.
    const deploy = async (promise: bigint, price: bigint) => {
      await owner.writeContract({ address: FACTORY, abi: FACTORY_ABI, functionName: "createListing", args: [{ gateway, promiseBlocks: promise, ticketLifetime: 30n, collectWindow: 30n, price, compensationBps: 10_000, feeBps: 300 }] });
    };
    await deploy(8n, 1000n);
    await deploy(15n, 2000n);
    const all = (await pub.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: "allListings" })) as Address[];
    const atlasAddr = all[all.length - 2];
    const lumenAddr = all[all.length - 1];
    for (const l of [atlasAddr, lumenAddr]) {
      await owner.writeContract({ address: TUSD8, abi: TOKEN_ABI, functionName: "approve", args: [l, 10_000_000n] });
      await owner.writeContract({ address: l, abi: CG_ABI, functionName: "addBond", args: [1_000_000n] });
    }
    await owner.writeContract({ address: TUSD8, abi: TOKEN_ABI, functionName: "transfer", args: [agent, 2_000_000n] });

    const sellers = await startSellers();
    const registry: ListingRegistry = {
      atlas: { id: "atlas", address: atlasAddr, description: "t", inputRules: [{ field: "txHash", kind: "txHash" }], responseFields: ["hash", "status", "block", "from", "to"], chainCheck: "tx", sellerUrl: sellers.atlasUrl, sellerTimeoutMs: 8000 },
      lumen: { id: "lumen", address: lumenAddr, description: "t", inputRules: [{ field: "prompt", kind: "text", maxLength: 2000 }], responseFields: ["reply"], sellerUrl: sellers.lumenUrl, sellerTimeoutMs: 8000 },
    } satisfies ListingRegistry;

    const store = new Store(":memory:");
    const gw = makeChainClients({ rpcUrl: RPC, chainId: CHAIN_ID, gatewayKey: GATEWAY_KEY });
    const signer = makeRootSigner({ gatewayKey: GATEWAY_KEY, mldsaSeed: "0x" + "07".repeat(32) as Hex });
    const stamper = new Stamper({ store, chain: gw, signRoot: signer.sign });
    stamper.start(500);

    const readTerms = async (listing: Address): Promise<ListingTerms> => ({
      price: BigInt(await rd.readContract({ address: listing, abi: LISTING_ABI, functionName: "price" })),
      promiseBlocks: BigInt(await rd.readContract({ address: listing, abi: LISTING_ABI, functionName: "promiseBlocks" })),
      ticketLifetime: BigInt(await rd.readContract({ address: listing, abi: LISTING_ABI, functionName: "ticketLifetime" })),
      paused: false,
    });
    const chainCtx = { chainId: CHAIN_ID, token: TUSD8, tokenName: "tUSD8", tokenVersion: "2" };
    const app = createApp({ store, registry, chain: chainCtx, readTerms, call: { chain: gw, stamper, stampWaitMs: 15_000, deliveryWaitMs: 15_000 } });
    // Case F: a stamp that does not land in time. The stamp wait is 1 ms, so the request is not confirmed.
    const appNoStamp = createApp({ store, registry, chain: chainCtx, readTerms, call: { chain: gw, stamper, stampWaitMs: 1, deliveryWaitMs: 15_000 } });

    const balance = (a: Address) => pub.readContract({ address: TUSD8, abi: TOKEN_ABI, functionName: "balanceOf", args: [a] }) as Promise<bigint>;
    const ticketState = async (listing: Address, id: Hex) =>
      Number((await rd.readContract({ address: listing, abi: LISTING_ABI, functionName: "tickets", args: [id] }))[4]);

    async function runCall(a: typeof app, listing: "atlas" | "lumen", input: Record<string, string>) {
      const q = await a.quote({ listing, agent, input }, "harness");
      if (q.status !== 200) return { quote: q, call: null as null | { status: number; body: any }, id: null as Hex | null };
      const quote = q.body as any;
      const td = quote.typedData;
      const signature = await agentAccount.signTypedData({
        domain: td.domain,
        types: td.types,
        primaryType: td.primaryType,
        message: { ...td.message, value: BigInt(td.message.value), validAfter: 0n, validBefore: BigInt(td.message.validBefore) },
      });
      const c = await a.call({ ticketId: quote.ticketId, signature }, "harness");
      return { quote: q, call: c, id: quote.ticketId as Hex };
    }

    // Settle and refund through the gateway key, which relays the refund.
    const relayRefund = async (listing: Address, id: Hex) => {
      const s = Number(await rd.readContract({ address: listing, abi: LISTING_ABI, functionName: "settlesAt", args: [id] }));
      const head = Number(await pub.getBlockNumber({ cacheTime: 0 }));
      if (head <= s) await rpc("anvil_mine", ["0x" + (s - head + 2).toString(16)]);
      await gw.withLock(async () => {
        const h = await (gw.walletClient as any).writeContract({ address: listing, abi: LISTING_ABI, functionName: "refund", args: [id], account: gw.account, chain: gw.walletClient.chain });
        await pub.waitForTransactionReceipt({ hash: h });
      });
    };

    const agentStart = await balance(agent);

    // A1: Atlas honest. Delivered, then collected by the seller.
    sellerMode.atlas = "honest";
    const a1 = await runCall(app, "atlas", { txHash: ATLAS_TX });
    record("A1 Atlas honest", "delivered", a1.call?.body?.status ?? "none");
    if (a1.id) {
      const proof = app.proof(a1.id).body as any;
      await owner.writeContract({
        address: atlasAddr, abi: CG_ABI, functionName: "collect",
        args: [a1.id, { requestHash: proof.requestHash, responseHash: proof.responseHash, requestRoot: proof.requestRoot, requestProof: proof.requestProof, deliveryRoot: proof.deliveryRoot, deliveryProof: proof.deliveryProof }],
      });
      record("A1 Atlas collected", "2", String(await ticketState(atlasAddr, a1.id)));
      record("A1 delivered in promise", "true", String(a1.call?.body?.withinPromise));
    }

    // A2: Lumen honest.
    sellerMode.lumen = "honest";
    const a2 = await runCall(app, "lumen", { prompt: "did my payment go through?" });
    record("A2 Lumen honest", "delivered", a2.call?.body?.status ?? "none");
    if (a2.id) {
      const proof = app.proof(a2.id).body as any;
      await owner.writeContract({
        address: lumenAddr, abi: CG_ABI, functionName: "collect",
        args: [a2.id, { requestHash: proof.requestHash, responseHash: proof.responseHash, requestRoot: proof.requestRoot, requestProof: proof.requestProof, deliveryRoot: proof.deliveryRoot, deliveryProof: proof.deliveryProof }],
      });
      record("A2 Lumen collected", "2", String(await ticketState(lumenAddr, a2.id)));
    }

    // B: Atlas lies about the status. Chain check fails, no delivery stamp, refund.
    sellerMode.atlas = "lie";
    const b = await runCall(app, "atlas", { txHash: ATLAS_TX });
    record("B Atlas lies", "502", String(b.call?.status));
    record("B reason mentions status", "true", String(JSON.stringify(b.call?.body ?? {}).includes("status mismatch")));
    if (b.id) {
      await relayRefund(atlasAddr, b.id);
      record("B refunded", "3", String(await ticketState(atlasAddr, b.id)));
    }
    sellerMode.atlas = "honest";

    // C: Lumen omits the reply field. Format check fails, refund.
    sellerMode.lumen = "omit";
    const c = await runCall(app, "lumen", { prompt: "did my payment go through?" });
    record("C Lumen omits reply", "502", String(c.call?.status));
    if (c.id) {
      await relayRefund(lumenAddr, c.id);
      record("C refunded", "3", String(await ticketState(lumenAddr, c.id)));
    }
    sellerMode.lumen = "honest";

    // D: Lumen stalls 20 blocks past a 15-block promise. Gateway refuses to stamp late, refund.
    sellerMode.lumen = "stall";
    const d = await runCall(app, "lumen", { prompt: "did my payment go through?" });
    record("D Lumen stalls", "504", String(d.call?.status));
    if (d.id) {
      await relayRefund(lumenAddr, d.id);
      record("D refunded", "3", String(await ticketState(lumenAddr, d.id)));
    }
    sellerMode.lumen = "honest";

    // E: malformed transaction hash, refused before any payment.
    const balBeforeE = await balance(agent);
    const e = await app.quote({ listing: "atlas", agent, input: { txHash: "0x1234" } }, "harness");
    record("E malformed hash refused", "400", String(e.status));
    record("E nothing paid", "true", String((await balance(agent)) === balBeforeE));

    // F: paid, but the request stamp does not land in time. Refund.
    const f = await runCall(appNoStamp, "atlas", { txHash: ATLAS_TX });
    record("F request not stamped", "502", String(f.call?.status));
    if (f.id) {
      // Model the lost stamp: the request leaf never reaches the stamper.
      store.db.prepare("DELETE FROM pending_leaves WHERE ticket_id = ?").run(f.id);
      await relayRefund(atlasAddr, f.id);
      record("F refunded", "3", String(await ticketState(atlasAddr, f.id)));
    }

    // Money: delivered prices are gone for good (A1 1000, A2 2000). Every refunded call returns its price,
    // and compensation comes from the seller's bond (B 1000, C 2000, D 2000, F 1000). Net gain is 6000 - 3000.
    const agentEnd = await balance(agent);
    record("agent end = start - delivered prices + compensation", String(agentStart + 3000n), String(agentEnd));

    const atlasDelivered = await pub.readContract({ address: atlasAddr, abi: CG_ABI, functionName: "delivered" });
    const lumenDelivered = await pub.readContract({ address: lumenAddr, abi: CG_ABI, functionName: "delivered" });
    // Every anchored batch carries both signatures, and they verify against the gateway address and its ML-DSA key.
    const batches = (app.stamps().body as any).batches as { root: Hex; signatures: Record<string, string> }[];
    let signedOk = 0;
    for (const b of batches) if (b.signatures && (await verifyRootSignatures(b.root, b.signatures, gateway))) signedOk++;
    record("batches with valid ECDSA + ML-DSA-65 signatures", String(batches.length), String(signedOk));

    record("Atlas delivered count", "1", String(atlasDelivered));
    record("Lumen delivered count", "1", String(lumenDelivered));
  } catch (e) {
    failed = true;
    console.error("replay aborted:", e);
  } finally {
    fork.kill();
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
