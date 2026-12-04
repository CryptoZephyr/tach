import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

export const LISTING_ABI = parseAbi([
  "function price() view returns (uint96)",
  "function promiseBlocks() view returns (uint64)",
  "function compensationBps() view returns (uint16)",
  "function ticketLifetime() view returns (uint64)",
  "function paused() view returns (bool)",
  "function gateway() view returns (address)",
  "function tickets(bytes32) view returns (address agent, uint96 price, uint96 compensation, uint64 expiresAt, uint8 state)",
  "function requestRootAt(bytes32) view returns (uint64)",
  "function deliveryRootAt(bytes32) view returns (uint64)",
  "function anchorRequests(bytes32 root)",
  "function anchorDeliveries(bytes32 root)",
  "function buy(bytes32 ticketId, address agent, uint256 validAfter, uint256 validBefore, uint8 v, bytes32 r, bytes32 s)",
  "function refund(bytes32 ticketId)",
  "function settlesAt(bytes32 ticketId) view returns (uint64)",
]);

export type ChainClients = {
  chainId: number;
  publicClient: PublicClient;
  walletClient: WalletClient;
  account: PrivateKeyAccount;
  /// Serializes every gateway transaction so nonces never collide.
  withLock: <T>(fn: () => Promise<T>) => Promise<T>;
  /// Native gas spent by relayed transactions (buys, anchors), accumulated by sendAndWait. Read by /health.
  gasSpent: { wei: bigint };
  /// Next nonce to use, kept locally so several transactions can be in flight at once. null means "ask the chain".
  nonce: { next: number | null };
};

export function makeChainClients(args: { rpcUrl: string; chainId: number; gatewayKey: Hex }): ChainClients {
  const chain = defineChain({
    id: args.chainId,
    name: `chain-${args.chainId}`,
    nativeCurrency: { name: "native", symbol: "NATIVE", decimals: 18 },
    rpcUrls: { default: { http: [args.rpcUrl] } },
  });
  const account = privateKeyToAccount(args.gatewayKey);
  const transport = http(args.rpcUrl);
  const publicClient = createPublicClient({ chain, transport });
  const walletClient = createWalletClient({ chain, transport, account });

  let tail: Promise<unknown> = Promise.resolve();
  const withLock = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => undefined);
    return run;
  };

  return {
    chainId: args.chainId,
    publicClient,
    walletClient,
    account,
    withLock,
    gasSpent: { wei: 0n },
    nonce: { next: null },
  };
}

/// Sends a gateway transaction and waits for its receipt. Throws if the transaction reverts.
export type ContractCall = { address: Address; abi: readonly unknown[]; functionName: string; args: readonly unknown[] };

export async function sendAndWait(c: ChainClients, request: ContractCall) {
  // Only the send is serialized, so nonces never collide. The wait for the receipt happens outside the lock, which lets
  // several calls share a block instead of queueing behind each other's confirmations.
  const sendOnce = () => c.withLock(async () => {
    try {
      if (c.nonce.next === null) c.nonce.next = await c.publicClient.getTransactionCount({ address: c.account.address, blockTag: "pending" });
      // viem's writeContract generics do not accept a dynamic ABI, so the call is widened here only.
      const params = { ...request, account: c.account, chain: c.walletClient.chain, nonce: c.nonce.next } as never;
      const h = await c.walletClient.writeContract(params);
      c.nonce.next += 1;
      return h;
    } catch (e) {
      c.nonce.next = null; // re-read from the chain on the next send
      throw e;
    }
  });
  // If something outside this process used the wallet, the cached nonce is stale. One retry re-reads it.
  const hash = await sendOnce().catch((e: Error) => (/nonce/i.test(e.message) ? sendOnce() : Promise.reject(e)));
  // Bounded wait so one unmined transaction cannot hold the stamper's flush forever.
  const receipt = await c.publicClient.waitForTransactionReceipt({ hash, timeout: 120_000, pollingInterval: 400 });
  if (receipt.status !== "success") throw new Error(`transaction reverted: ${hash}`);
  c.gasSpent.wei += receipt.gasUsed * receipt.effectiveGasPrice;
  return { hash, receipt };
}

export type { Address };
