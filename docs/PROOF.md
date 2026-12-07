# Proof of the test runs

Everything here ran live on Aevum testnet (chain 44005), not on a fork. The runs use a separate lab listing so they do not touch the public record on the site. The lab listing has the same terms as Atlas: 0.001 tUSD8 a call, a 10 block promise, 100% compensation, a 3% fee.

- Lab listing: [0x98e3DD2062Ef1384b89611c3358D9AeAEDf0F471](https://explorer-test.qday.info/address/0x98e3DD2062Ef1384b89611c3358D9AeAEDf0F471)
- Created in [0x3a8954e9...164368](https://explorer-test.qday.info/tx/0x3a8954e922e6c10d8afc4e84e252a35c9a22076b0cf39228a37e2a3c58164368), bond added in [0x9c2f9f85...e15cb7](https://explorer-test.qday.info/tx/0x9c2f9f853701e73084a9441e273cd376d07d0a42754e72cf727362bcaee15cb7)
- A local gateway stamps and settles for the lab listing. A local seller can be told to misbehave on purpose.

## The six cases

Each case is one real call. The buyer signs one gasless payment. The table shows what the gateway did at the moment of the call and where the ticket ended up on chain, with nobody pushing it.

| Case | What the seller did | At the call | Final on chain | Result |
| --- | --- | --- | --- | --- |
| 1 Honest delivery | Answered correctly and fast | answered, within promise: true | paid (ticket `0x29d3b5ec...431fd1`) | PASS |
| 2 Bad input | Never reached (input was not a transaction hash) | refused before payment: quote refused (400): {error:invalid input,details:[txHash must be a 32-byte hex transaction hash]} | no ticket created | PASS |
| 3 Missing promised field | Left out a promised field | refund path: answer failed checks, no delivery stamped | refunded (ticket `0x5d6c87bc...fcd16b`) | PASS |
| 4 Lying seller | Answered with a status that contradicts the chain | refund path: answer failed checks, no delivery stamped | refunded (ticket `0x305243fd...8a5a42`) | PASS |
| 5 Late answer | Answered after the promise | refund path: answer arrived after the promise, no delivery stamped | refunded (ticket `0x47e67833...2e62f3`) | PASS |
| 6 Seller never answers | Never answered | refund path: seller did not deliver, refund is due after settlement | refunded (ticket `0x1e72c416...7059dc`) | PASS |

Net effect for the buyer across the six cases: +0.003 tUSD8. That is four compensations of 0.001 tUSD8 minus the one call that was delivered and paid for.

Run it again: `LAB_DIR=/some/scratch/dir MY_PRIVATE_KEY=... npx tsx test/lab/setup.ts` then `npx tsx test/lab/six.ts`, from the `gateway` folder.

## The 200 call soak

200 paid calls through the same stack, 4 at a time, over 16.7 minutes. The seller was honest, so every call should be delivered on time and paid out.

| Measure | Result |
| --- | --- |
| Calls sent | 200 |
| Answered | 185 |
| Answered within the promise | 170 |
| Went down the refund path | 15 |
| Errors before any payment | 0 |
| Ended paid to the seller on chain | 170 |
| Ended refunded on chain | 30 |
| Still open when the run ended | 0 |
| Latency per call, median / 95th percentile / worst | 18.3 s / 25.7 s / 29.4 s |
| Spent by the buyer, net | 0.14 tUSD8 |


## What the soaks found, and what changed

The 200 call soak ran three times on the timelocked contracts, and the first two runs each found a real fault in the settler, the part of the gateway that collects delivered tickets and refunds missed ones. Run 3 is the table above. All three used the same lab listing and the same honest seller.

| Run | Settler | Answered on time | Ended paid | Ended refunded | Stuck |
| --- | --- | --- | --- | --- | --- |
| 1 | One ticket at a time | 199 | 105 | 95 | 0 |
| 2 | Concurrent, but the orphan scan ran first | 169 | 147 | 53 | 0 |
| 3 | Concurrent, orphan scan in the background | 170 | 170 | 30 | 0 |

- Run 1: nearly every call was on time, yet 95 ended refunded. The collect worked when tried right after delivery. The settler just handled tickets one at a time, each with two reads and a receipt wait, and fell behind. It reached many tickets after the refund window had opened, so honest deliveries were refunded and the seller lost bond. Fix: settle several tickets at once, closest to their deadline first.
- Run 2: the first 35 tickets were all refunded and everything after them was paid. The new orphan scan ran before the settle loop. On a fresh database it first read every old ticket on the listing one by one, so collecting stalled for about a minute after start. On a real deployment that would happen after every restart. Fix: the scan runs in the background on its own, checks tickets against the database directly and reads in parallel.
- Run 3: paid equals on time, 170 of 170. The 30 refunded calls were all late: 15 answers arrived after the promise and the gateway refused to stamp them, and 15 were stamped delivered more than 10 blocks after the request, which the contract cannot collect. Every late call was refunded and nothing was left open.

The honest number from run 3 is the on-time rate: 170 of 200, 85%, at 4 calls at a time against a 10 block promise. That is a latency limit of this lab setup (one wallet and one public RPC node shared by the buyer, the stamper and the settler), not a settlement fault. Raise the promise or lower the concurrency and the rate rises. At this load the guarantee held in both directions: no on-time call went unpaid and no late call went unrefunded.

An earlier soak on the previous contracts is worth keeping because it found a different limit. Before the stamper fix, 18.5% of calls to an honest seller missed the promise at 4 at a time (163 of 200 on time), because request and delivery batches were anchored one after the other. The fix lets each listing and kind of batch anchor on its own.

Raw results for each run are kept outside the repository with the lab keys. This page is generated from them by `gateway/test/lab/report.ts`.

## Live on the production gateway

After the redeploy, three calls went through the hosted gateway at https://tach-gateway.onrender.com, one to each built-in listing.

| Listing | Result | Ticket |
| --- | --- | --- |
| atlas | answered, within promise: True | `0xd998e16f...db26b7` |
| fx | answered, within promise: True | `0xd66bed0d...237bfe` |
| lumen | answered, within promise: True | `0xec15beb1...8abd00` |

The newest stamp on that gateway carries both signatures, and both verify. The ECDSA signature checks against the gateway wallet. The ML-DSA-65 signature passes the on-chain verifier at `0x09e07f66a47e7f265e547a0958cb3a6f80f15704` as a read-only call. The Live page has a button that makes the same check from the browser.

Self-serve onboarding was tried the same way. A fresh wallet that is not the gateway wallet made a listing through the factory ([`0x7DBE009B0b4FE1de962dbD28BA60f782785CF278`](https://explorer-test.qday.info/address/0x7DBE009B0b4FE1de962dbD28BA60f782785CF278), created in [`0x4fac6562...eb80fb`](https://explorer-test.qday.info/tx/0x4fac65622f53088c5f260b3424a3901a53390471a942225121c21d7563eb80fb)). A registration signed by a different wallet was refused with a 401. The one signed by the listing's seller was accepted as `fx-mirror`, and a paid call to it was answered inside its promise. Its first attempt failed with nothing charged because the treasury wallet, which is also the gateway wallet, had sent transactions outside the gateway and left its cached nonce stale. The gateway now re-reads the nonce and retries once.

## After the audit fixes

The hosted gateway and all three sellers were redeployed from commit `388601d`, with the sellers now requiring a shared secret from the gateway. Two more Atlas calls went through it on 5 December 2026.

| Case | Result | Ticket |
| --- | --- | --- |
| Real transaction hash | answered, then collected by the settler | `0x7fa9b0db...339942` |
| Transaction hash that does not exist | the seller answered 404, the gateway stamped no delivery, and the settler refunded the buyer with compensation | `0xe2adb121...0af764` |

Calling a seller directly without the secret returns 401, so the sellers can no longer be used as open endpoints.

## The cascade on testnet

On 7 December 2026 an agent with a vault budget bought the Brief listing twice. Brief buys its exchange rate from FX through the same gateway. The first call was answered in 22.7 seconds and Brief kept 0.000335. For the second, the FX seller was switched to slow for the run, so FX missed its promise, Brief missed its own, and the agent was refunded with compensation. Brief lost 0.0005 and the four balance changes summed to zero. Ticket ids, the money table and the limits are in [CASCADE.md](CASCADE.md). The fault switch on the FX seller was on only for that run and has been removed.

