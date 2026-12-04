// Turn the lab results into docs/PROOF.md. Run: LAB_DIR=... npx tsx test/lab/report.ts > ../docs/PROOF.md
import fs from "node:fs";
import { EXPLORER, labDir, loadLab } from "./common.ts";

const lab = loadLab();
const six = JSON.parse(fs.readFileSync(`${labDir()}/six.json`, "utf8"));
const soak = fs.existsSync(`${labDir()}/soak.json`) ? JSON.parse(fs.readFileSync(`${labDir()}/soak.json`, "utf8")) : null;
const short = (h: string) => `${h.slice(0, 10)}...${h.slice(-6)}`;
const tusd = (micro: string) => (Number(micro) / 1e6).toFixed(6).replace(/0+$/, "").replace(/\.$/, "");

const out: string[] = [];
out.push(`# Proof of the test runs

Everything here ran live on Aevum testnet (chain 44005), not on a fork. The runs use a separate lab listing so they do not touch the public record on the site. The lab listing has the same terms as Atlas: 0.001 tUSD8 a call, a 10 block promise, 100% compensation, a 3% fee.

- Lab listing: [${lab.listing}](${EXPLORER}/address/${lab.listing})
- Created in [${short(lab.createdTx!)}](${EXPLORER}/tx/${lab.createdTx}), bond added in [${short(lab.bondTx!)}](${EXPLORER}/tx/${lab.bondTx})
- A local gateway stamps and settles for the lab listing. A local seller can be told to misbehave on purpose.

## The six cases

Each case is one real call. The buyer signs one gasless payment. The table shows what the gateway did at the moment of the call and where the ticket ended up on chain, with nobody pushing it.

| Case | What the seller did | At the call | Final on chain | Result |
| --- | --- | --- | --- | --- |`);
const did: Record<string, string> = {
  "1 Honest delivery": "Answered correctly and fast",
  "2 Bad input": "Never reached (input was not a transaction hash)",
  "3 Missing promised field": "Left out a promised field",
  "4 Lying seller": "Answered with a status that contradicts the chain",
  "5 Late answer": "Answered after the promise",
  "6 Seller never answers": "Never answered",
};
for (const r of six.rows) {
  const at = r.outcome.replace(/\|/g, "/").replace(/"/g, "");
  out.push(`| ${r.name} | ${did[r.name] ?? ""} | ${at} | ${r.final}${r.ticket ? ` (ticket \`${short(r.ticket)}\`)` : ""} | ${r.note} |`);
}
out.push(`
Net effect for the buyer across the six cases: ${Number(six.buyerNetMicroTusd8) >= 0 ? "+" : ""}${tusd(six.buyerNetMicroTusd8)} tUSD8. That is four compensations of 0.001 tUSD8 minus the one call that was delivered and paid for.

Run it again: \`LAB_DIR=/some/scratch/dir MY_PRIVATE_KEY=... npx tsx test/lab/setup.ts\` then \`npx tsx test/lab/six.ts\`, from the \`gateway\` folder.
`);

if (soak) {
  out.push(`## The ${soak.calls} call soak

${soak.calls} paid calls through the same stack, ${soak.concurrency} at a time, over ${soak.minutes} minutes. The seller was honest, so every call should be delivered on time and paid out.

| Measure | Result |
| --- | --- |
| Calls sent | ${soak.calls} |
| Answered | ${soak.answered} |
| Answered within the promise | ${soak.onTime} |
| Went down the refund path | ${soak.refundPath} |
| Errors before any payment | ${soak.errors} |
| Ended paid to the seller on chain | ${soak.settledPaid} |
| Ended refunded on chain | ${soak.settledRefunded} |
| Still open when the run ended | ${soak.unsettled} |
| Latency per call, median / 95th percentile / worst | ${(soak.latencyMs.p50 / 1000).toFixed(1)} s / ${(soak.latencyMs.p95 / 1000).toFixed(1)} s / ${(soak.latencyMs.max / 1000).toFixed(1)} s |
| Spent by the buyer, net | ${tusd(soak.buyerSpentMicroTusd8)} tUSD8 |
`);
}
console.log(out.join("\n"));
