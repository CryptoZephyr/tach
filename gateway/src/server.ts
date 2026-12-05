import { createServer, type IncomingMessage } from "node:http";
import type { Address } from "viem";
import { createApp } from "./app.ts";
import { makeChainClients, LISTING_ABI } from "./chain.ts";
import { loadConfig } from "./config.ts";
import { RateLimiter } from "./ratelimit.ts";
import { makeRootSigner, verifyMldsaOnChain } from "./signing.ts";
import { Settler } from "./settle.ts";
import { Faucet } from "./faucet.ts";
import { Stamper } from "./stamper.ts";
import { loadRegistered, register } from "./register.ts";
import { checkSellerUrl, probeSeller } from "./sellers.ts";
import { Store } from "./store.ts";
import type { ListingTerms } from "./quote.ts";
import { clientIp } from "./clientip.ts";

const config = loadConfig();
if (!config.gatewayKey) throw new Error("GATEWAY_PRIVATE_KEY is required to stamp and relay");

const store = new Store(process.env.DATABASE_URL ?? config.dbPath);
await store.ready;
const chain = makeChainClients({ rpcUrl: config.rpcUrl, chainId: config.chain.chainId, gatewayKey: config.gatewayKey });
const signer = config.mldsaSeed ? makeRootSigner({ gatewayKey: config.gatewayKey, mldsaSeed: config.mldsaSeed }) : undefined;
const verifyBatch =
  config.onchainMldsaCheck && signer
    ? (root: `0x${string}`, sigs: Record<string, string>) => verifyMldsaOnChain(chain.publicClient, config.mldsaVerifier, root, sigs)
    : undefined;
const loaded = await loadRegistered(store, config.registry);
if (loaded) console.log(`loaded ${loaded} registered listing(s)`);
const readyLimiter = new RateLimiter(Number(process.env.READY_PER_MINUTE ?? 30));
const registerLimiter = new RateLimiter(Number(process.env.REGISTER_PER_MINUTE ?? 5));
const stamper = new Stamper({ store, chain, signRoot: signer?.sign, verifyBatch });
if (config.stamperEnabled) stamper.start(250);
// Collect delivered tickets and refund unproven ones from inside the gateway. SETTLE=off disables it, for example
// when a separate collect bot and watcher are running. SETTLER_PRIVATE_KEY gives the settler its own wallet, so its
// transactions never share a nonce with the stamper or with an outside bot that uses the gateway wallet. Collect and
// refund are open to anyone, so any funded key can settle.
let settler: Settler | undefined;
let settlerChain = chain;
if (config.stamperEnabled && process.env.SETTLE !== "off") {
  const budget = BigInt(process.env.SETTLE_GAS_BUDGET_WEI ?? "500000000000000000"); // 0.5 native, per process
  if (process.env.SETTLER_PRIVATE_KEY) {
    settlerChain = makeChainClients({ rpcUrl: config.rpcUrl, chainId: config.chain.chainId, gatewayKey: process.env.SETTLER_PRIVATE_KEY as `0x${string}` });
  }
  settler = new Settler({ store, chain: settlerChain, listings: () => Object.values(config.registry).map((x) => x.address), pollMs: Number(process.env.SETTLE_POLL_MS ?? 2000), gasBudgetWei: budget });
  settler.start();
}

async function readTerms(listing: Address): Promise<ListingTerms> {
  const c = chain.publicClient;
  const [price, promiseBlocks, ticketLifetime, compensationBps, paused, gateway] = await Promise.all([
    c.readContract({ address: listing, abi: LISTING_ABI, functionName: "price" }),
    c.readContract({ address: listing, abi: LISTING_ABI, functionName: "promiseBlocks" }),
    c.readContract({ address: listing, abi: LISTING_ABI, functionName: "ticketLifetime" }),
    c.readContract({ address: listing, abi: LISTING_ABI, functionName: "compensationBps" }),
    c.readContract({ address: listing, abi: LISTING_ABI, functionName: "paused" }),
    c.readContract({ address: listing, abi: LISTING_ABI, functionName: "gateway" }),
  ]);
  return { price, promiseBlocks, ticketLifetime, compensationBps: BigInt(compensationBps), paused, gateway };
}

const app = createApp({
  registry: config.registry,
  chain: { ...config.chain, relayer: { address: chain.account.address, gasSpent: chain.gasSpent } },
  readTerms,
  store,
  limiter: new RateLimiter(config.rateLimitPerMinute),
  call: { chain, stamper, stampWaitMs: config.stampWaitMs },
});

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 16_384) reject(new Error("body too large"));
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error("invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

// Free test tUSD8 for new wallets. Off unless FAUCET_PRIVATE_KEY is set. The faucet wallet is its own key with its own
// small balance, so the most it can ever lose is what it holds.
let faucet: Faucet | undefined;
if (process.env.FAUCET_PRIVATE_KEY) {
  const faucetChain = makeChainClients({ rpcUrl: config.rpcUrl, chainId: config.chain.chainId, gatewayKey: process.env.FAUCET_PRIVATE_KEY as `0x${string}` });
  faucet = new Faucet({ store, chain: faucetChain, token: config.chain.token, amount: BigInt(process.env.FAUCET_AMOUNT ?? "20000"), perIpPerDay: Number(process.env.FAUCET_PER_IP_PER_DAY ?? 3) });
}

// The public app reads this gateway from the browser. It holds no cookies and no secrets, so any origin may call it.
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

createServer(async (req, res) => {
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", ...CORS });
    res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  };
  const client = clientIp(req);
  const url = new URL(req.url ?? "/", "http://x");
  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS);
      return res.end();
    }
    if (req.method === "GET" && url.pathname === "/health") {
      const r = app.health();
      const body = r.body as Record<string, unknown>;
      if (settler) body.settler = { address: settlerChain.account.address, ...settler.counts, gasSpentNative: settlerChain.gasSpent.wei.toString() };
      return send(r.status, body);
    }
    // The public app calls this when a page opens. It wakes the sellers behind each listing, which sleep on the free
    // plan, so the first real call is not refunded for a cold start. It reveals nothing and costs nothing.
    if (req.method === "GET" && url.pathname === "/warm") {
      const woke: string[] = [];
      for (const spec of Object.values(config.registry)) {
        if (spec.registered) continue; // a registered seller is not woken from here
        try {
          const u = new URL(spec.sellerUrl);
          if (u.hostname === "127.0.0.1" || u.hostname === "localhost") continue;
          woke.push(spec.id);
          void fetch(`${u.origin}/health`, { signal: AbortSignal.timeout(90_000) }).catch(() => {});
        } catch { /* a bad seller URL is ignored here, the call path reports it */ }
      }
      return send(200, { ok: true, waking: woke });
    }
    // Is the seller behind this listing awake right now? The app holds the Buy button until it is, so a cold seller
    // never costs a buyer a refund. Each check starts the wake-up if the seller is asleep.
    if (req.method === "GET" && url.pathname === "/ready") {
      const spec = config.registry[url.searchParams.get("listing") ?? ""];
      if (!spec) return send(404, { error: "unknown listing" });
      let ready = false;
      try {
        const u = new URL(spec.sellerUrl);
        if (spec.registered) {
          // Registered sellers are third parties, so this endpoint cannot be used to make the gateway probe them in bulk.
          if (!readyLimiter.allow(clientIp(req))) return send(429, { error: "too many readiness checks, wait a minute" });
          ready = (await checkSellerUrl(spec.sellerUrl)) === null && (await probeSeller(spec.sellerUrl, 4000));
          return send(200, { listing: spec.id, ready });
        }
        ready = u.hostname === "127.0.0.1" || u.hostname === "localhost" || (await fetch(`${u.origin}/health`, { signal: AbortSignal.timeout(4000) })).ok;
      } catch { ready = false; }
      return send(200, { listing: spec.id, ready });
    }
    if (url.pathname === "/faucet") {
      if (!faucet) return send(404, { enabled: false, error: "the faucet is not turned on" });
      if (req.method === "GET") { const r = await faucet.info(); return send(r.status, r.body); }
      if (req.method === "POST") {
        const payload = (await readBody(req).catch(() => null)) as { address?: unknown } | null;
        if (payload === null) return send(400, { error: "body must be JSON" });
        const r = await faucet.claim(payload.address, clientIp(req));
        return send(r.status, r.body);
      }
    }
    if (req.method === "GET" && url.pathname === "/listings") {
      return send(200, {
        listings: Object.values(config.registry).map((s) => ({
          id: s.id, address: s.address, description: s.description, registered: Boolean(s.registered),
          inputRules: s.inputRules, responseFields: s.responseFields,
        })),
        registration: { open: Boolean(config.factory), factory: config.factory ?? null, gateway: chain.account.address },
      });
    }
    if (req.method === "POST" && url.pathname === "/register") {
      if (!registerLimiter.allow(clientIp(req))) return send(429, { error: "too many registration attempts, wait a minute" });
      const payload = await readBody(req).catch(() => null);
      if (payload === null) return send(400, { error: "body must be JSON" });
      const r = await register(
        { registry: config.registry, store, publicClient: chain.publicClient, chainId: config.chain.chainId, factory: config.factory, relayer: chain.account.address },
        payload,
      );
      return send(r.status, r.body);
    }
    if (req.method === "GET" && url.pathname.startsWith("/proof/")) {
      const r = await app.proof(url.pathname.slice("/proof/".length));
      return send(r.status, r.body);
    }
    if (req.method === "GET" && url.pathname === "/tickets") {
      const r = await app.tickets(url.searchParams.get("listing") ?? undefined, url.searchParams.get("stage") ?? "delivered");
      return send(r.status, r.body);
    }
    if (req.method === "GET" && url.pathname === "/stamps") {
      const r = await app.stamps(url.searchParams.get("listing") ?? undefined, Number(url.searchParams.get("limit")) || undefined);
      return send(r.status, r.body);
    }
    if (req.method === "POST" && (url.pathname === "/quote" || url.pathname === "/call")) {
      const payload = await readBody(req).catch(() => null);
      if (payload === null) return send(400, { error: "body must be JSON" });
      const r = url.pathname === "/quote" ? await app.quote(payload, client) : await app.call(payload, client);
      return send(r.status, r.body);
    }
    send(404, { error: "not found" });
  } catch (e) {
    console.error(e);
    send(500, { error: "internal error" });
  }
}).listen(config.port, () => {
  console.log(`tach gateway on :${config.port}, chain ${config.chain.chainId}`);
});
