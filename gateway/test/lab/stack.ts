// Start a local gateway and a fault-controllable Atlas seller against the live chain and the lab listing.
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";
import path from "node:path";
import { labDir, loadLab, sleep } from "./common.ts";

export const GW = "http://127.0.0.1:8890";
export const SELLER = "http://127.0.0.1:8891";
const procs: ChildProcess[] = [];
const root = path.resolve(import.meta.dirname, "../../..");

export async function startStack() {
  const lab = loadLab();
  rmSync(`${labDir()}/gw.db`, { force: true });
  const run = (cwd: string, script: string, env: Record<string, string>, label: string) => {
    const p = spawn("node_modules/.bin/tsx", [script], { cwd: path.join(root, cwd), env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    p.stdout!.on("data", (d) => process.env.LAB_VERBOSE && process.stdout.write(`[${label}] ${d}`));
    p.stderr!.on("data", (d) => process.stderr.write(`[${label}] ${d}`));
    procs.push(p);
  };
  run("sellers", "src/atlas.ts", { PORT: "8891", ALLOW_FAULT_CONTROL: "1", SLOW_MS: "14000" }, "seller");
  run("gateway", "src/server.ts", {
    PORT: "8890", ATLAS_LISTING: lab.listing!, GATEWAY_PRIVATE_KEY: lab.gatewayKey, DB_PATH: `${labDir()}/gw.db`,
    ATLAS_SELLER_URL: `${SELLER}/answer`, ATLAS_SELLER_TIMEOUT_MS: "20000", RATE_LIMIT_PER_MINUTE: "100000",
    GATEWAY_MLDSA_SEED: `0x${randomBytes(32).toString("hex")}`,
  }, "gateway");
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${GW}/health`)).ok && (await fetch(`${SELLER}/health`)).ok) return lab; } catch { /* not up yet */ }
    await sleep(1000);
  }
  throw new Error("lab stack did not start");
}
export const stopStack = () => { for (const p of procs) p.kill(); };
export const setFault = (mode: string) => fetch(`${SELLER}/__fault`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode }) });
