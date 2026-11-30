import { createServer } from "node:http";
import { createPublicClient, http, parseAbi, type Address } from "viem";
import { createApp } from "./app.ts";
import { loadConfig } from "./config.ts";
import type { ListingTerms } from "./quote.ts";

const LISTING_ABI = parseAbi([
  "function price() view returns (uint96)",
  "function promiseBlocks() view returns (uint64)",
  "function ticketLifetime() view returns (uint64)",
  "function paused() view returns (bool)",
]);

const config = loadConfig();
const client = createPublicClient({ transport: http(config.rpcUrl) });

async function readTerms(listing: Address): Promise<ListingTerms> {
  const [price, promiseBlocks, ticketLifetime, paused] = await Promise.all([
    client.readContract({ address: listing, abi: LISTING_ABI, functionName: "price" }),
    client.readContract({ address: listing, abi: LISTING_ABI, functionName: "promiseBlocks" }),
    client.readContract({ address: listing, abi: LISTING_ABI, functionName: "ticketLifetime" }),
    client.readContract({ address: listing, abi: LISTING_ABI, functionName: "paused" }),
  ]);
  return { price, promiseBlocks, ticketLifetime, paused };
}

const app = createApp({ registry: config.registry, chain: config.chain, readTerms });

function readBody(req: import("node:http").IncomingMessage): Promise<unknown> {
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

createServer(async (req, res) => {
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body, (_k, v) => (typeof v === "bigint" ? v.toString() : v)));
  };
  try {
    if (req.method === "GET" && req.url === "/health") {
      const r = app.health();
      return send(r.status, r.body);
    }
    if (req.method === "POST" && req.url === "/quote") {
      const payload = await readBody(req).catch(() => null);
      if (payload === null) return send(400, { error: "body must be JSON" });
      const r = await app.quote(payload);
      return send(r.status, r.body);
    }
    send(404, { error: "not found" });
  } catch (e) {
    send(500, { error: "internal error" });
  }
}).listen(config.port, () => {
  console.log(`tach gateway on :${config.port}, chain ${config.chain.chainId}`);
});
