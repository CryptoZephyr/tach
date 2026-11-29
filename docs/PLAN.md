# Build plan to 11 Dec 2026

Draft. Order matters more than dates.

1. Contracts: CallGuarantee ported with tests. Add a factory so a seller can open a listing in one call.
2. Gateway: turn the S24 spike into a service. Input check before payment, request and delivery stamps batched as Merkle roots, public stamp log.
3. Sellers: Atlas (chain lookups, checked against the chain) and Lumen (model replies via SERV, fields and timing only).
4. Demo buyer: a payment-support agent that answers "did my payment go through?" with Atlas and writes replies with Lumen.
5. Watcher and relayer: triggers refunds after the window and pays gas for gasless buys.
6. Owner app and provider portal, reworded from the mockup to guaranteed calls.
7. Session vault with spend limits and revoke for the agent's owner.
8. Hybrid ECDSA plus ML-DSA signatures on gateway stamps.
9. Docs, demo video, pitch, live demo dry run. Submit by 10 Dec for a day of margin.

## Open questions

- Fee level (around 1% of guaranteed volume) and who pays gas for refunds.
- Recheck agora402 and scan other challenge submissions before the deadline.
