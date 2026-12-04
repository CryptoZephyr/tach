# Architecture

## The idea in one paragraph

A buyer signs one gasless payment. The price goes into an escrow contract. A gateway starts a block clock when it forwards the request, checks the answer, and stamps the delivery only if the answer is in time and passes the listing's checks. The seller collects with those stamps. If the stamps never arrive, anyone can trigger a refund after a fixed number of blocks, and the buyer gets the price back plus compensation from the seller's bond.

## Parts

```
 buyer or agent                     Tach gateway                    seller service
 ──────────────                     ────────────                    ──────────────
 1. ask for a quote  ──────────────▶ reads terms from the chain
 2. sign payment (EIP-3009) ───────▶ 3. buy on chain (gateway pays gas)
                                     4. stamp request  ──────────┐
                                     5. forward request ───────────▶ answers
                                     6. check the answer         │
                                     7. stamp delivery ──────────┤
                                                                 ▼
                              CallGuarantee contract (one per listing)
                              escrow + bond + stamps + collect + refund
                                                                 ▲
 settler (inside the gateway) ── collect with proofs, or refund ─┘
```

| Part | Where | Job |
| --- | --- | --- |
| CallGuarantee | `contracts/src/CallGuarantee.sol` | One per listing. Holds the escrow and the bond, takes the stamps, pays the seller on a valid collect and the buyer on a refund |
| TachFactory | `contracts/src/TachFactory.sol` | Creates a CallGuarantee with the seller's terms and keeps a list per seller |
| SessionVault | `contracts/src/SessionVault.sol` | An owner funds it and lets each agent key draw a listing's price within caps |
| Gateway | `gateway/` | Quote, buy, stamp, forward, check, prove. Also runs the settler |
| Sellers | `sellers/` | Atlas (chain lookup), Lumen (model reply), FX (exchange rate) |
| App | `app/` | The site: catalog, live numbers, try-a-call, agent budgets, seller portal |

## One call, step by step

1. Quote. The buyer posts the listing and the input. The gateway validates the input, reads price, promise and compensation from the chain, and returns the exact payment to sign. Bad input is refused here, before any payment.
2. Buy. The buyer signs an EIP-3009 authorization. The gateway sends `buy`, and the token pulls the price into escrow. The contract reserves the compensation from the free bond. If the bond cannot cover it, the buy reverts and nothing is charged.
3. Stamp the request. The gateway batches request leaves into a Merkle root and anchors it. The block of that anchor is the start of the clock.
4. Forward and check. The gateway sends the request to the seller, then checks the answer: the promised fields are present, and for Atlas the answer matches the chain.
5. Stamp the delivery. Only a passing answer inside the promise gets a delivery stamp.
6. Settle. The settler collects with the two Merkle proofs. The contract checks that the delivery block is within the promise of the request block, pays the seller minus the fee, and counts a delivery. With no valid proof, after the collect window anyone can call `refund`.

## Time

Everything is counted in blocks: promise, ticket lifetime and collect window. On Aevum a block is about one second. A promise of 10 blocks is about 10 seconds.

## Proofs and signatures

Each stamped batch root carries two signatures from the gateway: ECDSA, and ML-DSA-65 (post-quantum). The contract checks the anchor by caller, and the proofs by Merkle inclusion. The signatures let anyone verify later that the gateway stood behind a root, and the ML-DSA one keeps that true if ECDSA is broken.

## Gateway API

| Endpoint | Purpose |
| --- | --- |
| `POST /quote` | Validate input, read terms, return the payment to sign |
| `POST /call` | Buy, stamp, forward, check, stamp, answer |
| `GET /proof/:id` | The stamps and Merkle proofs for a ticket |
| `GET /tickets` | Tickets by listing and stage |
| `GET /stamps` | The public stamp log |
| `GET /listings` | The listings this gateway serves |
| `GET /ready` and `GET /warm` | Wake sleeping sellers and check they are up |
| `GET /health` | Relayer and settler status and counters |

## Choices worth explaining

- No claims, no disputes, no arbiters. The only things judged are things a machine can check: time and fields.
- The gateway is a witness, not a custodian. It cannot move buyer funds or touch a bond.
- Refunds and collects are open to anyone and pay fixed recipients, so there is nothing to front-run.
- The default outcome is a refund. A missing stamp always means money back.
- The gateway refuses to sell a listing whose witness key is no longer its own.
- Shanghai EVM only: solc 0.8.24, no MCOPY, no transient storage, no blob opcodes.

## Deployments

Addresses and transaction hashes are in [DEPLOYMENTS.md](DEPLOYMENTS.md). Test results are in [PROOF.md](PROOF.md).
