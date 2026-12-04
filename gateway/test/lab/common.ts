// Lab tooling for live proof runs on Aevum testnet. Keys come from env vars or a scratch dir (LAB_DIR), never the repo.
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import fs from "node:fs";

export const RPC = process.env.RPC_URL ?? "https://rpc-test.qday.info";
export const EXPLORER = "https://explorer-test.qday.info";
export const TOKEN = "0x456569838f1d43009A91ebA4263147Afd7233483" as Address;
export const FACTORY = "0xD2a33034b37E8dBDA28B2959fFbb60aFc4311d8C" as Address;
export const chain = defineChain({ id: 44005, name: "aevum", nativeCurrency: { name: "A", symbol: "A", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
export const pub = createPublicClient({ chain, transport: http(RPC) });

export const factoryAbi = parseAbi([
  "struct ListingParams { address gateway; uint64 promiseBlocks; uint64 ticketLifetime; uint64 collectWindow; uint96 price; uint16 compensationBps; uint16 feeBps; }",
  "function createListing(ListingParams p) returns (address)",
  "function listingsOf(address seller) view returns (address[])",
]);
export const guaranteeAbi = parseAbi([
  "function bond() view returns (uint256)", "function committed() view returns (uint256)",
  "function delivered() view returns (uint256)", "function refunded() view returns (uint256)",
  "function tickets(bytes32) view returns (address agent, uint96 price, uint96 compensation, uint64 expiresAt, uint8 state)",
  "function addBond(uint256 amount)", "function withdrawBond(uint256 amount)", "function setPaused(bool value)",
]);
export const tokenAbi = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)", "function approve(address,uint256) returns (bool)"]);

export const labDir = () => { const d = process.env.LAB_DIR; if (!d) throw new Error("set LAB_DIR to a scratch directory outside the repo"); return d; };
export type Lab = { gatewayKey: Hex; gateway: Address; buyerKey: Hex; buyer: Address; listing?: Address; createdTx?: Hex; bondTx?: Hex };
export const loadLab = (): Lab => JSON.parse(fs.readFileSync(`${labDir()}/lab.json`, "utf8"));
export const saveLab = (l: Lab) => fs.writeFileSync(`${labDir()}/lab.json`, JSON.stringify(l, null, 2), { mode: 0o600 });

export const walletFor = (key: Hex) => createWalletClient({ account: privateKeyToAccount(key), chain, transport: http(RPC) });
export const treasury = () => {
  const k = process.env.MY_PRIVATE_KEY; if (!k) throw new Error("MY_PRIVATE_KEY is not set");
  return walletFor((k.startsWith("0x") ? k : `0x${k}`) as Hex);
};
export const send = async (hash: Promise<Hex>) => { const h = await hash; await pub.waitForTransactionReceipt({ hash: h }); return h; };
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const tx = (h: string) => `${EXPLORER}/tx/${h}`;
export const state = async (listing: Address, id: Hex) => (["none", "open", "paid", "refunded"] as const)[(await pub.readContract({ address: listing, abi: guaranteeAbi, functionName: "tickets", args: [id] }))[4]];
export const bal = (a: Address) => pub.readContract({ address: TOKEN, abi: tokenAbi, functionName: "balanceOf", args: [a] });
