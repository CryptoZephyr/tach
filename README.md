# Tach

**A money-back guarantee for paid AI agent calls: the seller puts up a bond, and if the answer is late, a contract refunds you plus extra.**

[Open the app](https://tach-hq.vercel.app) · [Demo video](https://youtu.be/nnQEMQfAWzY) · [Live numbers](https://tach-hq.vercel.app/#/live) · [Gateway health](https://tach-gateway.onrender.com/health) · [Contracts](#deployments) · [Proof](docs/PROOF.md)

<img src="docs/screenshots/home.png" alt="Tach home page: the headline Late answer? Money back, and a live panel of calls guaranteed, delivered on time, refunded automatically and tUSD8 backing the sellers" width="820">

Built for the Aevum Builder Challenge #1 on DoraHacks. Runs on the QDay Aevum testnet (chain 44005) with test tokens.

## Demo video

A 2 minute 27 second walkthrough of a live call, the cascade and the refund proof: https://youtu.be/nnQEMQfAWzY

## The problem

- AI agents now pay per call for APIs and data. If the answer comes late or never, the money is simply gone.
- A rating or a review can't help an agent that has to decide in the next second.
- Refund promises live in terms of service. Getting one means a support ticket, a human and a wait.
- A seller who never meant to deliver loses nothing.

Tach makes the promise something the chain enforces. The seller names a deadline and locks a bond. The buyer's payment waits in escrow. A late answer pays the buyer back, with no claim to file.

## What Tach does

Tach is a delivery guarantee for paid API calls, like "30 minutes or it's free", enforced by code.

- **Buyers** sign one gasless payment per call. The price goes into escrow. If the seller is on time they are paid, and if not you get the price back plus compensation from their bond.
- **Sellers** create a listing with a price, a deadline (counted in Aevum blocks, about one second each) and a bond that covers the compensation. A listing can only sell while its free bond covers the next compensation.
- **The gateway** is the witness. It starts a block clock when it forwards the request, checks the answer, and publishes signed, Merkle-anchored stamps for the request and the delivery. It cannot move your money. The contract only pays out on proofs against those anchored roots.
- **Anyone** can trigger a refund once a ticket has expired without a valid delivery. If the gateway goes down, every open ticket refunds.

<img src="docs/screenshots/two-endings.png" alt="One Atlas call with two endings: delivered on time and the seller is paid, or late and the buyer gets the price back plus compensation" width="820">

## A guided tour

Five minutes, no real money. You need a browser wallet such as MetaMask. Everything runs on Aevum testnet.

### 1. Open the app and press Start here

The Start page is a five-step checklist. Each step turns green when it is done: get a wallet, connect it, switch to Aevum testnet, get some test tUSD8, make your first call.

<img src="docs/screenshots/start.png" alt="The Start page walking a new user through five steps" width="820">

### 2. Get test money

The Start page has a button that sends 0.02 tUSD8 to your wallet from a faucet wallet. One claim per address, three per IP address per day. A call costs 0.001 to 0.0055.

### 3. Pick a call and buy it

Open a call. Atlas explains an Aevum transaction and checks the answer against the chain. Lumen gives a short model reply. FX returns an exchange rate. Brief writes a one-line rate note by buying the rate through Tach itself. Paste an input, press the buy button and sign once. There is no gas to pay.

<img src="docs/screenshots/call.png" alt="The Atlas call page with its terms, bond and the Try this call button" width="820">

### 4. Watch the clock

The page shows the escrow, the 10 second deadline and the answer. It ends with either "Delivered on time, the seller was paid" or "Late, your refund is on its way".

### 5. See the whole record

The Live page lists the latest calls in plain language, with a timeline for each. Every figure is read from the contracts, not typed in.

<img src="docs/screenshots/live.png" alt="The Live page with chain-read totals and the latest calls" width="820">

[docs/DEMO.md](docs/DEMO.md) has a longer script, including a way to force a refund.

## What a guaranteed call covers

1. Bad input is rejected before any payment, and no ticket is created.
2. The answer arrives within the seller's promise, counted in Aevum blocks.
3. Every field the listing promised is present.
4. For Atlas, the answer matches the chain.

Answer quality is not guaranteed. Timing and promised fields are. Each call page lists what that listing checks.

## How one call moves

```mermaid
sequenceDiagram
    actor Buyer
    participant GW as Gateway
    participant Seller
    participant C as CallGuarantee contract

    Buyer->>GW: Ask for a quote (input is validated first)
    GW-->>Buyer: Exact payment to sign
    Buyer->>GW: Signed EIP-3009 payment
    GW->>C: buy (gateway pays gas, price goes to escrow)
    GW->>C: anchor request root (the clock starts at this block)
    GW->>Seller: Forward the request
    Seller-->>GW: Answer
    alt Valid answer inside the promise
        GW->>C: anchor delivery root
        GW->>C: collect with Merkle proofs
        C-->>Seller: Price, less the fee
    else Late, wrong or silent
        Note over C: No valid delivery stamp
        GW->>C: refund after the collect window (anyone can call it)
        C-->>Buyer: Price plus compensation from the bond
    end
```

More detail is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## What users control

These are enforced by `CallGuarantee`, not by the gateway or the app.

- A listing can't sell unless its free bond covers the next compensation (`BondCannotCover`).
- A seller can only withdraw free bond. Bond reserved for open tickets stays locked.
- Only the listing's gateway can anchor roots (`NotGateway`), and each root can be anchored once (`AlreadyAnchored`).
- A collect needs Merkle proofs against anchored roots (`RootNotAnchored`, `NotInRoot`). A delivery stamped before its request (`DeliveryBeforeRequest`) or after the deadline (`DeliveredTooLate`) is refused.
- A ticket can't be bought twice (`TicketExists`), and a collect can't run once its window has closed (`CollectWindowClosed`).
- A refund is open to anyone after the ticket's lifetime, the promise and the collect window have passed.
- The fee has a hard ceiling of 10% (`MAX_FEE_BPS`).
- Buying is gasless for the buyer: the payment is an EIP-3009 authorization whose nonce is bound to the listing and ticket.
- The seller can pause a listing, and the gateway key can only be changed by the seller, with an event.

## What happens when a seller misbehaves

Six cases ran live on Aevum testnet against a lab listing, with the seller told to misbehave on purpose. Each case is one real call.

| Case | What the seller did | Result |
| --- | --- | --- |
| Honest delivery | Answered correctly and fast | Paid |
| Bad input | Never reached | Refused before payment, no ticket |
| Missing promised field | Left a field out | Refunded automatically |
| Lying seller | Answered with a status that contradicts the chain | Refunded automatically |
| Late answer | Answered after the promise | Refunded automatically |
| Seller never answers | Silent | Refunded automatically |

Across the six cases the buyer ended up 0.003 tUSD8 ahead: four compensations of 0.001 minus the one call that was delivered and paid. Transaction links and the run script are in [docs/PROOF.md](docs/PROOF.md).

## Proof

- **Six failure cases:** all pass, live on the testnet.
- **200-call soak, last run on the timelocked contracts:** 4 calls at a time against a 10 block promise. 170 on time (85%), 170 paid, 30 refunded, 0 stuck, 0 errors. Every on-time call was paid and every late call was refunded.
- **What the soaks found:** the first run on the new contracts refunded 95 tickets that were delivered on time, because the settler handled tickets one at a time. The second refunded the first 35 after a start, because a new scan blocked it. Both are fixed, and all three runs are in [docs/PROOF.md](docs/PROOF.md). An earlier soak on the previous contracts found a stamping throughput limit that is also fixed.
- **Live on production:** three calls through the hosted gateway were answered on time, a fresh seller registered itself and was served, and the newest stamp verifies with both signatures, the post-quantum one on chain.
- **Tests:** 56 contract tests pass (2 skipped), 59 gateway tests pass.

Read the details, including what went wrong first, in [docs/PROOF.md](docs/PROOF.md).

## Guarantees that chain

A seller can be an agent that buys its own inputs through Tach. The Brief listing does this: it buys an exchange rate from FX before it answers. When FX is late, FX's bond pays Brief, Brief misses its own promise, and Brief's bond pays the buyer. On testnet the middle agent lost 0.0005 on a miss and not the 0.0055 it would have owed alone. The two live runs, the money at every hop and the limits are in [docs/CASCADE.md](docs/CASCADE.md).

## Deployments

Aevum testnet, chain 44005. RPC `https://rpc-test.qday.info`, explorer `https://explorer-test.qday.info`.

| Contract | Address | Transaction |
| --- | --- | --- |
| tUSD8 (existing token, 6 decimals, EIP-3009) | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) | Not deployed by us |
| TachFactory | [`0xD2a33034b37E8dBDA28B2959fFbb60aFc4311d8C`](https://explorer-test.qday.info/address/0xD2a33034b37E8dBDA28B2959fFbb60aFc4311d8C) | [`0x6785258650370557fffb4b52e1291d4057cc39d037a7cf9d8c0f9777ba6e56cf`](https://explorer-test.qday.info/tx/0x6785258650370557fffb4b52e1291d4057cc39d037a7cf9d8c0f9777ba6e56cf) |
| SessionVault | [`0xcEC46BB0D4A380955d451DBcb3412887924c6Ebf`](https://explorer-test.qday.info/address/0xcEC46BB0D4A380955d451DBcb3412887924c6Ebf) | [`0xb92912b291d145f9b45a6aebddd9dd03bbac3271d496ddfccd268a7c4bcab80c`](https://explorer-test.qday.info/tx/0xb92912b291d145f9b45a6aebddd9dd03bbac3271d496ddfccd268a7c4bcab80c) |
| Atlas listing | [`0x67f73d1fCdbE4539B8560079B08A6AfDD55Bb53A`](https://explorer-test.qday.info/address/0x67f73d1fCdbE4539B8560079B08A6AfDD55Bb53A) | [`0xca301a1be5fc0de1655b01dc82aa3ce3ce69959f18f24820d9d5b008c800f754`](https://explorer-test.qday.info/tx/0xca301a1be5fc0de1655b01dc82aa3ce3ce69959f18f24820d9d5b008c800f754) |
| Lumen listing | [`0xa1c2Ec201127E49a02A1a8A333C702c7D224Ab9a`](https://explorer-test.qday.info/address/0xa1c2Ec201127E49a02A1a8A333C702c7D224Ab9a) | [`0x187bb05920726cca25305e4708deea8305bf37e422932ce73ae4a764b91c4e2c`](https://explorer-test.qday.info/tx/0x187bb05920726cca25305e4708deea8305bf37e422932ce73ae4a764b91c4e2c) |
| Brief listing | [`0x2baAB2f8d8B146Ffa7Dd9eF92e43B37bbEa89610`](https://explorer-test.qday.info/address/0x2baAB2f8d8B146Ffa7Dd9eF92e43B37bbEa89610) | [`0x4bdb2bedb28eb0c374517aeec759e98acd59cf8f7fb19ab4af8637bcb5b6fb6c`](https://explorer-test.qday.info/tx/0x4bdb2bedb28eb0c374517aeec759e98acd59cf8f7fb19ab4af8637bcb5b6fb6c) |
| FX listing | [`0x5335aa5e0923e45D60eD6FB712417EEC53535fB5`](https://explorer-test.qday.info/address/0x5335aa5e0923e45D60eD6FB712417EEC53535fB5) | [`0xef1ab6dc37bf31d901a7b11c9be09c343b252067d0fd3513c81dd733142df5c6`](https://explorer-test.qday.info/tx/0xef1ab6dc37bf31d901a7b11c9be09c343b252067d0fd3513c81dd733142df5c6) |

Every contract above is source verified on the explorer. The transaction column shows the deployment for the factory and vault, and the `createListing` call for each listing. The listings are owned by their own seller wallet, `0xA6E4dA59AC5Aa505d0A3E0D2a2Fec6f8F5F1EcE5`, which is not the gateway wallet. The lab listing used for the proof runs is in [docs/PROOF.md](docs/PROOF.md) with its own transactions.

Full addresses, creation transactions and the retired development listings are in [docs/DEPLOYMENTS.md](docs/DEPLOYMENTS.md).

## Repository layout

| Folder | What it is |
| --- | --- |
| `contracts/` | Foundry project: `CallGuarantee` (escrow, bond, stamps, collect, refund), `TachFactory`, `SessionVault` |
| `gateway/` | The witness: quote, buy, stamp, forward, check, prove and settle. Also the faucet. Lab tools are in `gateway/test/lab/` |
| `sellers/` | Four sample sellers: Atlas (chain lookup), Lumen (model reply), FX (exchange rate) and Brief, an agent that buys the rate through Tach before it answers |
| `agent/` | A small SDK: `ask({ listing, input, account })` buys one guaranteed call, plus the cascade runner that buys Brief from a vault budget |
| `app/` | The website: Start walkthrough, calls, live numbers, agent budgets, seller portal |
| `docs/` | Architecture, threat model, proof, demo script, deployments, brand |

## Run it locally

```bash
git clone --recurse-submodules https://github.com/CryptoZephyr/tach
cd tach

# contracts, 56 tests (2 skipped)
(cd contracts && forge test)

# gateway unit tests, 59 tests
(cd gateway && npm ci && npm test)

# the site
(cd app && npm ci && npm run dev)
```

Contracts compile with solc 0.8.24 and `evm_version = "shanghai"`. Aevum is a Shanghai EVM, so there is no MCOPY, TSTORE or blob opcode.

## Environment variables

Keys come only from environment variables. Nothing writes a key to a file.

| Variable | Used by | Purpose |
| --- | --- | --- |
| `RPC_URL`, `CHAIN_ID`, `PORT` | gateway, sellers | Chain connection and listen port |
| `DATABASE_URL` | gateway | Where tickets and stamps are stored |
| `FACTORY`, `ATLAS_LISTING`, `LUMEN_LISTING`, `FX_LISTING` | gateway | The factory whose sellers may register, and the built-in listings |
| `GATEWAY_MLDSA_SEED`, `ONCHAIN_MLDSA_CHECK` | gateway | Post-quantum signing of every batch root, and an on-chain check before it is anchored |
| `SETTLER_PRIVATE_KEY`, `SETTLE`, `SETTLE_POLL_MS`, `SETTLE_GAS_BUDGET_WEI` | gateway | The settler that collects and refunds |
| `FAUCET_PRIVATE_KEY`, `FAUCET_AMOUNT`, `FAUCET_PER_IP_PER_DAY` | gateway | The free test tUSD8 faucet |
| `AGENT_PRIVATE_KEY`, `GATEWAY_URL` | agent examples | The buyer key and the gateway the example agent calls |
| `ALLOW_FAULT_CONTROL`, `FAULT`, `SLOW_MS` | sellers | Fault injection for the lab runs only |
| `BRIEF_LISTING`, `BRIEF_SELLER_URL`, `BRIEF_SELLER_TIMEOUT_MS` | gateway | Serves the Brief listing. The timeout defaults to 28 seconds because Brief makes a whole Tach purchase before it answers |
| `BRIEF_PRIVATE_KEY`, `GATEWAY_URL`, `UPSTREAM_LISTING` | Brief seller | The wallet Brief buys its inputs with, the gateway it buys through, and the listing it buys from (default `fx`) |

## Honest limits

- This is a testnet build with test tokens.
- The gateway is a trusted witness. It stamps what it checked, and its stamps are public. A seller who rotates the witness key must wait a delay of ticket lifetime plus promise plus collect window, and new buys stop while the change is queued. A seller who runs their own gateway still stamps their own tickets, so the listing page shows the witness address.
- Answer quality is not guaranteed, only timing and the fields a listing promised. A false answer that has every promised field and arrives on time still passes.
- At 4 calls at a time against a 10 block promise, 170 of 200 calls were on time (85%) on the last soak. Every on-time call was paid and every late call was refunded, with nothing left open. The misses are latency on a lab setup that shares one wallet and one public RPC node. Two earlier runs found settler faults that are fixed and written up in [docs/PROOF.md](docs/PROOF.md).
- A crash between the purchase and the stamp can leave a bought ticket the gateway never records. The settler reads purchase events from about 20,000 blocks back and refunds such tickets once their window closes. A ticket older than that is still refundable by anyone by hand.
- A seller who registers through the gateway gets the generic check only: the answer arrives in time and carries every field the seller named. The check against the chain is built in for Atlas only.
- The sample sellers run on a free plan and sleep when idle. The first call after a long quiet period can take up to a minute to start.

See [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) for who is trusted for what and the items still open.

## Licence

MIT. See [LICENSE](LICENSE).
