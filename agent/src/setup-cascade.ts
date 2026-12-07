// One-off setup for the cascade run: a throwaway vault owner and a throwaway agent, a vault with a small budget, and a session that
// lets the agent draw only for the Brief listing. Keys are written to RECOVERY_DIR (a scratch folder outside the repo), never printed.
//
//   RECOVERY_DIR=/scratch/recovery MY_PRIVATE_KEY=0x.. node_modules/.bin/tsx src/setup-cascade.ts
import fs from "node:fs";
import { createPublicClient, createWalletClient, defineChain, http, parseAbi, parseEther, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { VAULT_BYTECODE } from "../../app/src/vaultBytecode.ts";

const dir = process.env.RECOVERY_DIR;
if (!dir) throw new Error("set RECOVERY_DIR to a scratch directory outside the repo");
const RPC = process.env.RPC_URL ?? "https://rpc-test.qday.info";
const TOKEN = "0x456569838f1d43009A91ebA4263147Afd7233483" as Address;
const BRIEF = (process.env.BRIEF_LISTING ?? "0x2baAB2f8d8B146Ffa7Dd9eF92e43B37bbEa89610") as Address;
const BUDGET = BigInt(process.env.BUDGET ?? "50000"); // tUSD8 micro units, 0.05
const chain = defineChain({ id: 44005, name: "aevum", nativeCurrency: { name: "A", symbol: "A", decimals: 18 }, rpcUrls: { default: { http: [RPC] } } });
const pub = createPublicClient({ chain, transport: http(RPC) });
const send = async (h: Promise<Hex>) => { const x = await h; await pub.waitForTransactionReceipt({ hash: x }); return x; };
const k = process.env.MY_PRIVATE_KEY; if (!k) throw new Error("MY_PRIVATE_KEY is not set");
const treasury = createWalletClient({ account: privateKeyToAccount((k.startsWith("0x") ? k : `0x${k}`) as Hex), chain, transport: http(RPC) });

fs.mkdirSync(dir, { recursive: true });
const make = (name: string) => {
  const file = `${dir}/${name}.json`;
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8")) as { key: Hex; address: Address };
  const key = generatePrivateKey();
  const j = { key, address: privateKeyToAccount(key).address };
  fs.writeFileSync(file, JSON.stringify(j, null, 2), { mode: 0o600 });
  return j;
};
const owner = make("cascade-owner"), agent = make("cascade-agent");
console.log("owner", owner.address, "agent", agent.address);

const tokenAbi = parseAbi(["function transfer(address,uint256) returns (bool)", "function approve(address,uint256) returns (bool)"]);
await send(treasury.sendTransaction({ to: owner.address, value: parseEther("0.02") }));
await send(treasury.sendTransaction({ to: agent.address, value: parseEther("0.01") }));
await send(treasury.writeContract({ address: TOKEN, abi: tokenAbi, functionName: "transfer", args: [owner.address, BUDGET] }));

const ow = createWalletClient({ account: privateKeyToAccount(owner.key), chain, transport: http(RPC) });
const deployTx = await send(ow.deployContract({ abi: parseAbi(["constructor(address token_)"]), bytecode: VAULT_BYTECODE as Hex, args: [TOKEN] }));
const vault = (await pub.getTransactionReceipt({ hash: deployTx })).contractAddress as Address;
const vaultAbi = parseAbi(["function deposit(uint256)", "function setSession(address agent, uint96 perCallCap, uint96 dailyCap, uint64 expiresAt)", "function setAllowed(address agent, address listing, bool value)"]);
await send(ow.writeContract({ address: TOKEN, abi: tokenAbi, functionName: "approve", args: [vault, BUDGET] }));
await send(ow.writeContract({ address: vault, abi: vaultAbi, functionName: "deposit", args: [BUDGET] }));
const expires = BigInt(Math.floor(Date.now() / 1000) + 7 * 86400);
await send(ow.writeContract({ address: vault, abi: vaultAbi, functionName: "setSession", args: [agent.address, 10_000n, BUDGET, expires] }));
await send(ow.writeContract({ address: vault, abi: vaultAbi, functionName: "setAllowed", args: [agent.address, BRIEF, true] }));
fs.writeFileSync(`${dir}/cascade-vault.json`, JSON.stringify({ vault, deployTx, owner: owner.address, agent: agent.address }, null, 2), { mode: 0o600 });
console.log("vault", vault, "deployed in", deployTx, "budget", Number(BUDGET) / 1e6, "tUSD8, allowed listing", BRIEF);
