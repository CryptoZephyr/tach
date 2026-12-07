# Demo guide

Five minutes, start to finish. You need a browser wallet such as MetaMask. Nothing here costs real money. Everything runs on Aevum testnet with test tokens.

## 1. See what is happening

Open https://tach-hq.vercel.app. The panel on the right is live: calls guaranteed, delivered on time, refunded automatically, and the bond money backing the sellers. Every number is read from the contracts. Open the **Live** page to see the latest calls in plain words.

## 2. Get ready

Press **Start here**. The page walks through five steps and turns each one green when it is done.

1. Have a wallet.
2. Connect it.
3. Switch to Aevum testnet.
4. Press **Get free tUSD8**. This sends a small amount of test tUSD8 to your wallet. Each wallet can claim once.
5. Open the Atlas call.

## 3. Buy a call that succeeds

On the Atlas page the input is already filled with a real transaction hash. Press **Buy**.

- Your wallet asks for one signature. There is no gas and no transaction to confirm.
- The page shows the answer from the seller, and a green line: delivered on time.
- A minute later the receipt under the form changes from open to paid. The gateway's settler collected the payment for the seller with Merkle proofs.

## 4. Buy a call that fails, and watch the refund

Change the transaction hash to `0x0000000000000000000000000000000000000000000000000000000000000001`. This hash does not exist on the chain, so the gateway cannot verify the answer and will not stamp a delivery. Press **Buy**.

- The page says **Refund on its way**, with the reason.
- After the collect window, about a minute, the page says the refund has landed in your wallet.
- Your balance is higher than before the call: you got the price back plus the compensation. Nobody filed anything and you did not press a refund button.

Everything the seller could do wrong ends the same way: a missing field, a lying answer, a late answer, or no answer at all. [PROOF.md](PROOF.md) lists the live runs of all six cases.

## 5. Look around

- **Calls** shows each listing with its price, deadline and record.
- **My agents** is for people who run AI agents. You put tUSD8 in a budget only you control, then give each agent an allowance with a limit per call and per day. You can switch an agent off at any time.
- **Sell** is the seller portal. You create a listing, lock a bond, and watch your sales.

## 6. Check it on the chain

Every contract is live on the explorer with its source verified there: the factory, all five listings (Atlas, Lumen, FX, fx-mirror and Brief) and the SessionVault. The same source is in this repo under `contracts/src`. The addresses are in [DEPLOYMENTS.md](DEPLOYMENTS.md). On a listing's page on https://explorer-test.qday.info you can see the `Bought`, `Collected` and `Refunded` events for each call.

## 7. Call it from code

```ts
import { privateKeyToAccount } from "viem/accounts";
import { ask } from "./agent/src/sdk.ts";

const result = await ask({
  gatewayUrl: "https://tach-gateway.onrender.com",
  listing: "atlas",
  input: { txHash: "0x..." },          // any real Aevum transaction hash
  account: privateKeyToAccount(process.env.AGENT_KEY as `0x${string}`),
});
// { status: "answered", answer, withinPromise } or { status: "refund", reason, compensation }
```

The agent signs one payment and the gateway does the rest.

## 8. Run the proof yourself

The six failure cases and the 200-call soak run from `gateway/test/lab/`. They need a funded treasury key in `MY_PRIVATE_KEY` and a scratch folder in `LAB_DIR`. See [PROOF.md](PROOF.md) for the commands.

## If something looks stuck

The sellers run on a free plan and sleep after 15 minutes without traffic. The site wakes them when a page opens, and the Buy button waits until the seller is awake. The first call after a long quiet period can take up to a minute to start.
