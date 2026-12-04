import { parseAbi, type Address, type Hex } from "viem";
import type { ChainClients } from "./chain.ts";
import { sendAndWait } from "./chain.ts";
import type { Store } from "./store.ts";

const ABI = parseAbi(["function balanceOf(address) view returns (uint256)", "function transfer(address to, uint256 value) returns (bool)"]);
const ADDR = /^0x[0-9a-fA-F]{40}$/;
type Reply = { status: number; body: unknown };

export type FaucetDeps = {
  store: Store;
  chain: ChainClients; // the faucet's own wallet, so a drained faucet can never touch the gateway's gas or the settler's
  token: Address;
  amount: bigint; // tUSD8 per claim, 6 decimals
  perIpPerDay: number;
  now?: () => number; // seconds
};

/// Free test tUSD8 for new wallets. One claim per address, a few per IP per day, and a hard ceiling set by what the
/// faucet wallet holds. It sends only test tokens and never touches a listing, a bond or a ticket.
export class Faucet {
  constructor(private readonly d: FaucetDeps) {}
  private now() { return (this.d.now ?? (() => Math.floor(Date.now() / 1000)))(); }

  async info(): Promise<Reply> {
    let left = 0n;
    try { left = await this.d.chain.publicClient.readContract({ address: this.d.token, abi: ABI, functionName: "balanceOf", args: [this.d.chain.account.address] }); } catch { /* reported as unknown */ }
    return { status: 200, body: { enabled: true, amount: this.d.amount.toString(), claimsLeft: Number(left / this.d.amount), rule: "One claim per wallet." } };
  }

  async claim(address: unknown, ip: string): Promise<Reply> {
    if (typeof address !== "string" || !ADDR.test(address)) return { status: 400, body: { error: "address must be a 20-byte wallet address" } };
    const who = address.toLowerCase();
    const pub = this.d.chain.publicClient;
    const have = await pub.readContract({ address: this.d.token, abi: ABI, functionName: "balanceOf", args: [who as Address] }).catch(() => null);
    if (have === null) return { status: 503, body: { error: "could not read the chain, try again" } };
    if (have >= this.d.amount) return { status: 409, body: { error: "this wallet already holds enough test tUSD8" } };
    const since = this.now() - 86_400;
    const hits = await this.d.store.db.prepare("SELECT COUNT(*) AS n FROM faucet_claims WHERE ip = ? AND at > ?").get(ip, since);
    if (Number(hits?.n ?? 0) >= this.d.perIpPerDay) return { status: 429, body: { error: "this network has claimed its share for today, try again tomorrow" } };
    const mine = await pub.readContract({ address: this.d.token, abi: ABI, functionName: "balanceOf", args: [this.d.chain.account.address] }).catch(() => 0n);
    if (mine < this.d.amount) return { status: 503, body: { error: "the faucet is empty right now" } };
    // Reserve the claim first, so two quick requests cannot both pay out.
    const r = await this.d.store.db.prepare("INSERT INTO faucet_claims (address, ip, at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING").run(who, ip, this.now());
    if (r.rowCount === 0) return { status: 409, body: { error: "this wallet has already claimed" } };
    try {
      const { hash } = await sendAndWait(this.d.chain, { address: this.d.token, abi: ABI, functionName: "transfer", args: [who, this.d.amount] });
      await this.d.store.db.prepare("UPDATE faucet_claims SET tx = ? WHERE address = ?").run(hash, who);
      return { status: 200, body: { sent: this.d.amount.toString(), tx: hash as Hex } };
    } catch {
      await this.d.store.db.prepare("DELETE FROM faucet_claims WHERE address = ?").run(who);
      return { status: 502, body: { error: "the transfer failed, nothing was claimed. Try again" } };
    }
  }
}
