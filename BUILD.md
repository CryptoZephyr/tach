# Tach build plan

Money-back guarantee for paid agent calls on QDay Aevum. This file is the single source of truth for what gets built, in what order, and what "done" means for each piece.

- Today: 29 Nov 2026
- Submission deadline: 11 Dec 2026, 08:00 UTC (09:00 Lagos). Our target is 10 Dec, to leave a day of margin.
- Judging 12 to 14 Dec. Demo Day 15 Dec, live, top 5 only.

## What we are building

An agent buys a call from a seller by signing a tUSD8 authorization, so the agent pays no gas. The price waits in escrow. The gateway in the request path checks the input before payment, stamps the request on chain, forwards it, checks the answer, and stamps the delivery only if every check passes. The seller collects the price by proving a passing delivery landed within its promise, counted in blocks. If no proof arrives, anyone can trigger the refund, which pays back the price plus compensation from the seller's bond.

Demo sellers:

- Atlas: Aevum tx lookups (status, block, from, to). 0.1 cents, promise 8 blocks. Answers are checked against the chain.
- Lumen: model replies through SERV inference. 0.2 cents, promise 15 blocks. Only timing and promised fields are guaranteed, not quality.

Demo buyer: a payment-support agent that answers "did my payment go through?" with Atlas and writes the reply with Lumen.

## Scoring we are building against

Innovation 20, technical 15, safety and controls 15, real-world utility 15, UX 15, demo 10, docs 10. Each task below notes the criteria it serves.

## Repo layout (target)

```
contracts/      Foundry: CallGuarantee, TachFactory, SessionVault, deploy scripts
gateway/        Node service: quote, call, stamp batching, stamp log API
sellers/        Atlas and Lumen services
agent/          SDK (ask()) and the payment-support demo agent
watcher/        refund trigger and gas relayer
app/            owner app and provider portal (one web app, two sides)
docs/           architecture, threat model, demo script
```

## Status key

- [x] done
- [ ] to do
- (P0) must ship, (P1) should ship, (P2) only if time allows

---

## Phase 1: Contracts (29 to 30 Nov)

Serves: technical, safety and controls.

- [x] (P0) CallGuarantee: escrow, bond, request and delivery stamps, collect, refund. 7 tests pass.
- [x] (P0) Test-only EIP-3009 token, Foundry pinned to solc 0.8.24 and Shanghai.
- [ ] (P0) TachFactory: `createListing(gateway, promiseBlocks, ticketLifetime, collectWindow, price, compensationBps)` deploys a CallGuarantee with the caller as seller and emits `ListingCreated`. Add a registry view (`listings()`, `listingsOf(seller)`).
  - Done when: tests cover creation, ownership and event fields.
- [ ] (P0) Seller fee: a fee in basis points, taken on `collect` and sent to a treasury set at factory creation. Capped (for example 300 bps max) and frozen per listing.
  - Done when: tests show seller gets price minus fee, refunds are untouched by the fee.
- [ ] (P0) Stats views per listing: delivered, refunded, bond, free bond, on-time rate. The portal and agents read these.
- [ ] (P0) Edge-case tests: refund exactly at `settlesAt`, collect at the last block of the window, double collect, collect after refund, bond top-up while tickets are open, compensation rounding at small prices, wrong ticket in a valid proof, multi-leaf Merkle proofs.
- [ ] (P1) Fuzz test: random sequences of buy, stamp, collect and refund never let `committed` exceed `bond` or let the contract pay out more than it holds.
- [ ] (P1) SessionVault: the owner deposits tUSD8 and gives an agent key a per-call cap, a daily cap, an allowlist of listings and an expiry. The owner can revoke instantly. Refunds flow back into the vault.
  - Done when: tests cover each cap, revoke and refunds.
- [ ] (P0) Deploy script (`forge script`) for factory plus the two demo listings, reading keys from env only.
- [ ] (P0) Deploy to Aevum testnet and verify on Blockscout.
  - Done when: addresses are recorded in `docs/DEPLOYMENTS.md`.

## Phase 2: Gateway (30 Nov to 2 Dec)

Serves: technical, safety and controls, innovation.

- [ ] (P0) Service skeleton (Node, TypeScript), config from env, health endpoint.
- [ ] (P0) `POST /quote`: validates input against the listing's input schema before any payment. Returns price, promise, ticket id and the authorization data to sign.
- [ ] (P0) `POST /call`: takes the signed authorization, submits `buy`, queues the request leaf, forwards to the seller in parallel, never waits on the request receipt.
- [ ] (P0) Checks: required response fields per listing. For Atlas, a chain-truth check of status, block, from and to against the RPC.
- [ ] (P0) Stamp batcher: collects request and delivery leaves, builds Merkle trees, anchors roots once per block (or every N ms), keeps proofs for each ticket.
- [ ] (P0) Proof API: `GET /proof/:ticketId` returns everything `collect` needs.
- [ ] (P0) Public stamp log: `GET /stamps` lists every root, its block and its leaves, so anyone can audit what the gateway stamped and what it refused.
- [ ] (P0) Persist state in SQLite so a restart doesn't lose proofs.
- [ ] (P1) Hybrid signatures: the gateway signs each batch with ECDSA plus ML-DSA-65, published in the stamp log. Use the QDay-compatible keys from the spike (pq-js). Optional on-chain check with the S10 verifier.
- [ ] (P1) Rate limits and per-agent request caps.
- [ ] (P0) Integration test against a local anvil fork: honest, lying, missing-field, slow, bad-input and dropped cases, matching the S24 results.

## Phase 3: Sellers and demo agent (2 to 3 Dec)

Serves: real-world utility, demo.

- [ ] (P0) Atlas service: tx lookup with honest mode and demo fault modes (lie, slow) behind a flag the demo can toggle.
- [ ] (P0) Lumen service: SERV inference (gpt-6-luna, reasoning_effort none) with fault modes (drop field, slow).
- [ ] (P0) Seller collect bot: watches its stamps and calls `collect` immediately.
- [ ] (P0) SDK `ask(listing, input)`: quote, sign, call, return the answer, or return a refund receipt with the ticket id and settle block.
- [ ] (P0) Payment-support agent: takes a user question and a tx hash, calls Atlas, then Lumen, and replies. Shows what each call cost and whether it was refunded.
- [ ] (P1) Third listing from a real outside API, to show any seller can plug in.

## Phase 4: Watcher and relayer (3 Dec)

Serves: safety and controls, UX.

- [ ] (P0) Watcher polls `Bought` events (respecting the 1,000-block log cap, no WebSocket) and calls `refund` for any ticket past `settlesAt` that is still open.
- [ ] (P0) Relayer pays gas for gasless buys and refunds, with a gas budget and alerts when it runs low.
- [ ] (P1) Refunds paid into the SessionVault when the buyer is a vault.

## Phase 5: Owner app and provider portal (4 to 6 Dec)

Serves: UX, demo. Start from the mockup at tachos-mockup.vercel.app and reword everything from "fast lane" to "guaranteed calls".

Owner side:

- [ ] (P0) Connect wallet, create a session vault, fund it, set caps and the listing allowlist.
- [ ] (P0) Live call feed: each call with seller, price, promise, delivered block or refund, and explorer links.
- [ ] (P0) Revoke button that works instantly.
- [ ] (P0) Totals: spent, refunded, compensation earned.

Seller side:

- [ ] (P0) Create a listing through the factory: price, promise, compensation, input schema, required fields.
- [ ] (P0) Post and withdraw bond, with free versus committed bond shown clearly.
- [ ] (P0) Collections, refunds and on-time rate.

Shared:

- [ ] (P0) Public listing page an agent or person can read: terms, bond, record and stamp log link.
- [ ] (P0) Works on a phone. Dark and light themes.
- [ ] (P1) Activation flow polish using the activation-flow-ux skill.
- [ ] (P0) Deploy to Vercel with a public URL.

## Phase 6: Hardening (7 Dec)

Serves: safety and controls, technical.

- [ ] (P0) Threat model in `docs/THREAT-MODEL.md`, built from the hub's loophole table, with each risk, its fix and its test.
- [ ] (P0) End-to-end run on testnet with all six S24 cases through the real services, results logged.
- [ ] (P0) Soak test: 200 calls across both sellers, report delivered, refunded and settle times.
- [ ] (P1) Run the code-review skill over contracts and gateway, fix findings.
- [ ] (P0) Secret scan of the whole repo history.

## Phase 7: Docs, demo, submission (8 to 10 Dec)

Serves: docs, demo, innovation.

- [ ] (P0) README rewritten with the readme-framework skill: problem, how it works, live links, quickstart, contracts, tests.
- [ ] (P0) `docs/ARCHITECTURE.md` with a diagram of buyer, gateway, seller, chain and watcher.
- [ ] (P0) `docs/DEMO.md`: the live demo script, minute by minute, with a fallback if the RPC is slow.
- [ ] (P0) Demo video (hackathon-demo-video skill), 3 minutes max.
- [ ] (P1) Pitch video (hackathon-pitch-video skill).
- [ ] (P0) DoraHacks BUIDL page: description, links, video, contract addresses.
- [ ] (P0) Scan other challenge submissions and recheck agora402 before submitting.
- [ ] (P0) Submit by 10 Dec.

## After submission (11 to 15 Dec)

- [ ] Keep testnet services up through judging and Demo Day.
- [ ] Rehearse the live demo twice.
- [ ] Fund the relayer and seller bonds enough to survive judges trying it.

## Demand check (runs alongside the build)

- [ ] Write to 5 x402 sellers and 2 marketplace operators who have written about failed paid calls. Ask one question: would you post a bond to be listed as guaranteed?
- [ ] Log replies in the Notion hub. Quote real answers in the pitch, or drop the claim.

## Risks

- Gateway refusing to stamp honest deliveries. This hurts sellers, not buyers. Mitigation: open source, public stamp log, hybrid-signed batches.
- RPC slowness during the live demo. Mitigation: promises with headroom, a recorded fallback, a pre-warmed run.
- Scope. If time runs short, cut P1 and P2 items, never P0 safety items or tests.

## Rules

See `CLAUDE.md`. Shanghai EVM only, keys from env only, secret scan before every commit, test funds returned after each live run.
