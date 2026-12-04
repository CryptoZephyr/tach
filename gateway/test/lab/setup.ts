// Create the lab: a gateway wallet and a buyer wallet (throwaway, saved in LAB_DIR), then a lab listing with a bond.
// Run: LAB_DIR=/scratch/lab MY_PRIVATE_KEY=... npx tsx test/lab/setup.ts
import fs from "node:fs";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { parseEther, parseUnits } from "viem";
import { FACTORY, TOKEN, factoryAbi, guaranteeAbi, labDir, pub, saveLab, send, tokenAbi, treasury, tx, type Lab } from "./common.ts";

fs.mkdirSync(labDir(), { recursive: true });
const t = treasury();
const gk = generatePrivateKey(), bk = generatePrivateKey();
const lab: Lab = { gatewayKey: gk, gateway: privateKeyToAccount(gk).address, buyerKey: bk, buyer: privateKeyToAccount(bk).address };
saveLab(lab);
console.log("lab gateway", lab.gateway, "lab buyer", lab.buyer);

await send(t.sendTransaction({ to: lab.gateway, value: parseEther(process.env.LAB_GAS ?? "0.1") }));
await send(t.writeContract({ address: TOKEN, abi: tokenAbi, functionName: "transfer", args: [lab.buyer, parseUnits(process.env.LAB_BUYER ?? "0.3", 6)] }));

const params = { gateway: lab.gateway, promiseBlocks: 10n, ticketLifetime: 30n, collectWindow: 30n, price: 1000n, compensationBps: 10000, feeBps: 300 };
lab.createdTx = await send(t.writeContract({ address: FACTORY, abi: factoryAbi, functionName: "createListing", args: [params] }));
const all = await pub.readContract({ address: FACTORY, abi: factoryAbi, functionName: "listingsOf", args: [t.account.address] });
lab.listing = all[all.length - 1];
const bond = parseUnits(process.env.LAB_BOND ?? "0.1", 6);
await send(t.writeContract({ address: TOKEN, abi: tokenAbi, functionName: "approve", args: [lab.listing, bond] }));
lab.bondTx = await send(t.writeContract({ address: lab.listing, abi: guaranteeAbi, functionName: "addBond", args: [bond] }));
saveLab(lab);
console.log("lab listing", lab.listing, "created", tx(lab.createdTx), "bond", tx(lab.bondTx));
