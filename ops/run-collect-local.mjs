// Local supervisor for the seller collect bot. Cross-platform: Node 22+ on macOS, Linux, or Windows.
// Reads SELLER_PRIVATE_KEY from the environment. Never writes it to disk or prints it.
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const sellers = join(root, "sellers");
const once = process.argv.includes("--once");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

const [major] = process.versions.node.split(".").map(Number);
if (major < 22) {
  console.error("Node 22 or newer is required.");
  process.exit(1);
}
if (!process.env.SELLER_PRIVATE_KEY) {
  console.error("SELLER_PRIVATE_KEY is not set. Export it in your shell before running this script.");
  process.exit(1);
}

if (!existsSync(join(sellers, "node_modules"))) {
  console.log("Installing seller dependencies...");
  const install = spawnSync(npm, ["ci", "--prefix", sellers], { stdio: "inherit" });
  if (install.status !== 0) process.exit(install.status ?? 1);
}

const env = {
  ...process.env,
  GATEWAY_URL: process.env.GATEWAY_URL ?? "https://tach-gateway.onrender.com",
  RPC_URL: process.env.RPC_URL ?? "https://rpc-test.qday.info",
  CHAIN_ID: process.env.CHAIN_ID ?? "44005",
  LISTINGS: process.env.LISTINGS ?? "atlas,fx",
  POLL_MS: process.env.POLL_MS ?? "1000",
};

let child;
let stopping = false;

function start() {
  console.log(`Starting collect bot${once ? " (one poll)" : ""}...`);
  child = spawn(npm, ["--prefix", sellers, "run", "collect-bot", ...(once ? ["--", "--once"] : [])], {
    cwd: root,
    env,
    stdio: "inherit",
  });
  child.on("exit", (code, signal) => {
    if (stopping || once) return;
    console.error(`Collect bot exited (code ${code}, signal ${signal}). Restarting in 5 seconds...`);
    setTimeout(start, 5000);
  });
}

function stop(signal) {
  stopping = true;
  console.log(`Stopping collect bot (${signal})...`);
  child?.kill(signal);
  process.exit(0);
}

process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));
start();
