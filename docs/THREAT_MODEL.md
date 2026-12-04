# Threat model

Tach sells a narrow promise: a paid call is answered inside a block deadline, with the fields the seller promised, or the buyer gets the price back plus compensation from the seller's bond. This page lists who has to be trusted for that promise, what each attacker could try, what stops them, and what is still open.

## What is protected

- The price a buyer pays, while it sits in escrow.
- The seller's bond, which pays compensation.
- The seller's right to be paid for a call that really was delivered on time.
- An agent owner's funds in a SessionVault.

## Who is trusted for what

| Party | Trusted to | Not trusted to |
| --- | --- | --- |
| Contracts | Hold escrow and bond, and pay out by the rules in the code | Nothing else. They are the source of truth |
| Gateway | Stamp a request when it forwards one, and stamp a delivery only when the answer passes the listing's checks | Move buyer funds. It cannot withdraw a bond or take a price |
| Seller | Answer calls | Report their own delivery. Only the gateway's stamps count |
| Buyer or agent | Sign a payment for one call | Anything else. Each signature is bound to one ticket and one listing |
| Anyone | Trigger a refund or a collect | Nothing. Both pay fixed recipients, so front-running gains nothing |

The honest summary: Tach moves trust from the seller to a witness. A buyer has to trust that the gateway stamps honestly. The stamps are public, and if the gateway disappears the default outcome is a refund.

## Threats and what stops them

| Threat | What happens | Defence | Left over |
| --- | --- | --- | --- |
| Seller does not answer, answers late or answers wrongly in a checkable way | No delivery stamp | The ticket cannot be collected. After the collect window anyone can call refund and the buyer gets price plus compensation | None. Proven live, see PROOF.md |
| Seller omits a promised field | Gateway check fails | Same as above | None |
| Seller lies about a fact the chain can check (Atlas) | Gateway compares the answer with the chain and refuses to stamp | Same as above | Facts the chain cannot check are not verified. Lumen and FX only guarantee timing and fields |
| Gateway goes offline | No stamps | Every open ticket refunds. Buyers lose time, not money | Sellers lose sales while it is down |
| Gateway stamps a false delivery | Seller could collect for a bad answer | Stamps are public and hash the request and the response. Each batch root carries an ECDSA and an ML-DSA-65 signature. The gateway cannot touch bonds or other tickets | The buyer must trust the gateway's checks. This is the main trust assumption |
| Gateway key stolen | Attacker stamps false deliveries on tickets of listings that name this key | The key lives only in the host's secret store. A seller can queue a new witness with setGateway. New buys stop while it waits, the change applies only after the longest open ticket could settle, and both steps emit events | A stolen key can stamp false deliveries on tickets that are already open while the seller waits out the delay. The seller can also pause new sales at once with setPaused |
| Seller swaps the witness key to their own | A seller-controlled witness could stamp false deliveries | Rotation is timelocked in the contract: a queued change blocks new buys and applies only after ticket lifetime plus promise plus collect window. The gateway also reads the listing's witness before quoting and again before buying, and refuses to sell if it is not itself. The live listings use a seller wallet that is different from the gateway wallet | A seller who runs their own gateway can stamp their own tickets. Buyers of such a listing trust that seller. The listing page shows the witness address |
| Seller drains the bond to dodge compensation | Compensation would have no backing | withdrawBond only pays out the free part of the bond. The part reserved for open tickets cannot leave. A buy reverts if the free bond cannot cover its compensation | None |
| Replay of a payment signature | A second charge | The signature nonce is a hash of the listing and the ticket id, and a ticket id can exist once | None |
| Someone races a refund or a collect | Hoping to redirect funds | Both functions pay fixed recipients, the buyer and the seller. They carry a reentrancy guard | None |
| Reentrancy through the token | Double payout | nonReentrant on buy, collect, refund and withdrawBond, plus safe token transfers | None |
| Quote tampering | A cheaper price | The gateway reads price, promise and compensation from the chain on every quote and never from the request | None |
| Leaked agent key | Spending an owner's funds | SessionVault limits each agent to a per call cap, a daily cap, a listing allowlist and an expiry. Revoke takes effect on the next draw | A leaked key can still spend up to the caps |
| A registered seller points the gateway at an internal address | The gateway could be used to reach private services (SSRF) | Registered sellers must use public HTTPS on the standard port. The gateway refuses private, loopback, link-local and metadata addresses at connect time, follows no redirects and caps the size of the answer. It sends the seller only the buyer's input fields | The gateway does not judge what a registered seller's service does with the input |
| A registered seller claims to be someone else | Buyers see a listing under a name that is not theirs | The registration must be signed by the listing's on-chain seller and the factory must have made the listing. Registered listings are labelled as registered by their seller, and the gateway checks only timing and fields | Names are first come, first served. A name says nothing about who the seller is |
| Crash between buy and stamp | A ticket exists on chain that the gateway never recorded | The settler reads Bought events for every served listing and refunds any ticket that is still open after its window, whether or not the database knows it | The scan starts about 20,000 blocks back (about 5.5 hours) when the process starts |
| Spam and abuse | Flooding the gateway | Input validation per listing, a 16 KB body limit and a rate limit per client and per agent address | A determined flood from many addresses is not handled. Registration is capped at 5 attempts a minute per client and 50 registered listings |
| Settler wallet drained | Gas theft | The settler has its own wallet with a small balance and a per process gas budget. If it stops, anyone can call refund and collect by hand | None |

## Timing assumptions

Deadlines are counted in Aevum blocks, not seconds, so no clock can be bent. Blocks arrive about once a second. If the chain stalls, deadlines stall with it. A seller is never penalised for chain downtime, because the clock is the chain.

## What Tach does not guarantee

- That an answer is correct, useful or well written.
- Facts the gateway cannot check against the chain.
- That the gateway stays up. If it does not, buyers get refunds.
- Anything on mainnet. This is a testnet build with test tokens.

## Reporting

This is a hackathon build. If you find a hole, open an issue on the repository.
