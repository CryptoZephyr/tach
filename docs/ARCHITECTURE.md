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

Each stamped batch root carries two signatures from the gateway: ECDSA, and ML-DSA-65 (post-quantum). The listing contract accepts a root only from the gateway wallet and checks the proofs by Merkle inclusion. It does not check either signature. The signatures are for anyone who wants to check later that the gateway stood behind a root.

Aevum has an ML-DSA verifier contract (`0x09e07f66a47e7f265e547a0958cb3a6f80f15704`). A verify call costs about 9.7 million gas, so it is too heavy to run inside every buy or collect. The gateway makes a read-only call to it before it anchors a batch and refuses to anchor a root whose post-quantum signature does not verify. The Live page has a button that makes the same read-only call from the visitor's browser, so nobody has to take the gateway's word for it.

## Changing the witness key

The seller sets the witness (gateway) address when the listing is created. Changing it is a three step process. `setGateway` queues the change. While it is queued new buys revert, so no new ticket can depend on the old key. After `ticketLifetime + promiseBlocks + collectWindow` blocks, which is the time the longest open ticket needs to settle, anyone can call `applyGateway`. The seller can call `cancelGatewayChange` before that. The factory owner has no say in any of it.

## Seller onboarding

A seller who made a listing through the factory can ask the gateway to serve it with `POST /register`. The request carries the listing address, a short name, the seller's HTTPS address, the input fields and the answer fields. The seller signs the exact text with the wallet that owns the listing. The gateway checks four things before it adds the listing: the signature matches the listing's `seller()`, the factory made the listing, the listing names this gateway as its witness, and the seller's address is public HTTPS. Registered listings get the generic check (the answer arrives in time and carries every named field). The chain check is only for the built-in Atlas listing. Registrations are stored in the database and loaded at start.

## Gateway API

| Endpoint | Purpose |
| --- | --- |
| `POST /quote` | Validate input, read terms, return the payment to sign |
| `POST /call` | Buy, stamp, forward, check, stamp, answer |
| `GET /proof/:id` | The stamps and Merkle proofs for a ticket |
| `GET /tickets` | Tickets by listing and stage |
| `GET /stamps` | The public stamp log. `?limit=n` returns the newest n batches |
| `POST /register` | A seller signs and registers a listing made through the factory |
| `GET /listings` | The listings this gateway serves, with their fields and whether the seller registered them |
| `GET /ready` and `GET /warm` | Wake sleeping sellers and check they are up |
| `GET /health` | Relayer and settler status and counters |

## Choices worth explaining

- No claims, no disputes, no arbiters. The only things judged are things a machine can check: time and fields.
- The gateway is a witness, not a custodian. It cannot move buyer funds or touch a bond.
- Refunds and collects are open to anyone and pay fixed recipients, so there is nothing to front-run.
- The default outcome is a refund. A missing stamp always means money back.
- The gateway refuses to sell a listing whose witness key is no longer its own. Rotating the key is timelocked, so it cannot be used to strand open tickets.
- The seller wallet and the gateway wallet are different keys. A seller cannot stamp their own deliveries.
- The settler also reads the chain for tickets the gateway never recorded, so a crash between buying and stamping cannot trap a buyer's money.
- Shanghai EVM only: solc 0.8.24, no MCOPY, no transient storage, no blob opcodes.

## Deployments

Addresses and transaction hashes are in [DEPLOYMENTS.md](DEPLOYMENTS.md). Test results are in [PROOF.md](PROOF.md).
