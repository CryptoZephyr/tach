# Tach

Late answer? Money back.

Tach is a money-back guarantee for paid AI agent calls on QDay Aevum. An agent pays for an API call with one gasless signature. The payment sits in escrow. If a valid answer arrives inside the seller's deadline, the seller is paid. If not, anyone can trigger a refund, and the buyer gets the price back plus compensation from the seller's bond. Nobody files a claim.

Entry for the Aevum Builder Challenge #1 on DoraHacks.

- Live app: https://tach-design.vercel.app
- Gateway: https://tach-gateway.onrender.com/health
- Network: Aevum testnet, chain 44005

## Try it in three minutes

1. Open the app and press **Start here**.
2. Connect a wallet, switch to Aevum testnet and get a little test tUSD8 (the Start page has a button for it).
3. Open a call, press **Buy**, and watch the clock. The page shows the answer, then whether the seller was paid or you were refunded.

A longer walkthrough with a way to force a refund is in [docs/DEMO.md](docs/DEMO.md).

## What a guaranteed call covers

1. Bad input is rejected before payment.
2. The answer arrives within the seller's promise, counted in Aevum blocks.
3. Every field the listing promised is present.
4. For checkable data, the answer matches the chain.

Answer quality is not guaranteed. Timing and promised fields are.

## What is in the repo

| Folder | What it is |
| --- | --- |
| `contracts/` | Foundry project: `CallGuarantee` (escrow, bond, stamps, collect, refund), `TachFactory`, `SessionVault` |
| `gateway/` | The witness: quote, buy, stamp, forward, check, prove, and settle. Includes the lab tools in `gateway/test/lab/` |
| `sellers/` | Three sample sellers: Atlas (chain lookup), Lumen (model reply), FX (exchange rate) |
| `agent/` | A small SDK: `ask(listing, input)` buys one guaranteed call |
| `app/` | The website: catalog, live numbers, try-a-call, agent budgets, seller portal |
| `docs/` | Architecture, threat model, proof of the test runs, deployments, brand |

## Read next

- [Architecture](docs/ARCHITECTURE.md): how one call moves through the system.
- [Threat model](docs/THREAT_MODEL.md): who is trusted for what, and what is still open.
- [Proof](docs/PROOF.md): the six failure cases and a 200-call soak, run live on the testnet.
- [Deployments](docs/DEPLOYMENTS.md): contract addresses and transactions.

## Run it yourself

```bash
git clone --recurse-submodules https://github.com/CryptoZephyr/tach
cd tach

# contracts, 50 tests
(cd contracts && forge test)

# gateway unit tests
(cd gateway && npm ci && npm test)

# the site
(cd app && npm ci && npm run dev)
```

Contracts compile with solc 0.8.24 and `evm_version = "shanghai"`. Keys come only from environment variables and are never written to files.

## Network

- RPC `https://rpc-test.qday.info`, explorer `https://explorer-test.qday.info`
- tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals, EIP-3009
- TachFactory `0x9fF69E75CE02389d25337cc97D49acc15b982ce3`

## Limits

This is a testnet build with test tokens. The gateway is a trusted witness: it stamps what it checked, and its stamps are public. If it goes down, every open ticket refunds. See the threat model for the open items.
