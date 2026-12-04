# Proof of the test runs

Everything here ran live on Aevum testnet (chain 44005), not on a fork. The runs use a separate lab listing so they do not touch the public record on the site. The lab listing has the same terms as Atlas: 0.001 tUSD8 a call, a 10 block promise, 100% compensation, a 3% fee.

- Lab listing: [0x3e4881f861473C877818e4265EFB2577c6869222](https://explorer-test.qday.info/address/0x3e4881f861473C877818e4265EFB2577c6869222)
- Created in [0x94918f57...96bfe0](https://explorer-test.qday.info/tx/0x94918f57790c5c9f5d70b25bf00e1a7fdc0fcf9a28ecf540e628ad047f96bfe0), bond added in [0x29ca40fb...750cfd](https://explorer-test.qday.info/tx/0x29ca40fbf848de1209c73540a4babed973b5317bf4e78a92ab4ed00bac750cfd)
- A local gateway stamps and settles for the lab listing. A local seller can be told to misbehave on purpose.

## The six cases

Each case is one real call. The buyer signs one gasless payment. The table shows what the gateway did at the moment of the call and where the ticket ended up on chain, with nobody pushing it.

| Case | What the seller did | At the call | Final on chain | Result |
| --- | --- | --- | --- | --- |
| 1 Honest delivery | Answered correctly and fast | answered, within promise: true | paid (ticket `0x670e6360...940b61`) | PASS |
| 2 Bad input | Never reached (input was not a transaction hash) | refused before payment: quote refused (400): {error:invalid input,details:[txHash must be a 32-byte hex transaction hash]} | no ticket created | PASS |
| 3 Missing promised field | Left out a promised field | refund path: answer failed checks, no delivery stamped | refunded (ticket `0x453a2875...b066fd`) | PASS |
| 4 Lying seller | Answered with a status that contradicts the chain | refund path: answer failed checks, no delivery stamped | refunded (ticket `0x0c522cd1...2b3439`) | PASS |
| 5 Late answer | Answered after the promise | refund path: answer arrived after the promise, no delivery stamped | refunded (ticket `0x161b9c7e...07c48e`) | PASS |
| 6 Seller never answers | Never answered | refund path: seller did not deliver, refund is due after settlement | refunded (ticket `0x6cf644d6...aa7c2b`) | PASS |

Net effect for the buyer across the six cases: +0.003 tUSD8. That is four compensations of 0.001 tUSD8 minus the one call that was delivered and paid for.

Run it again: `LAB_DIR=/some/scratch/dir MY_PRIVATE_KEY=... npx tsx test/lab/setup.ts` then `npx tsx test/lab/six.ts`, from the `gateway` folder.

## The 60 call soak

60 paid calls through the same stack, 4 at a time, over 5.3 minutes. The seller was honest, so every call should be delivered on time and paid out.

| Measure | Result |
| --- | --- |
| Calls sent | 60 |
| Answered | 59 |
| Answered within the promise | 58 |
| Went down the refund path | 1 |
| Errors before any payment | 0 |
| Ended paid to the seller on chain | 58 |
| Ended refunded on chain | 2 |
| Still open when the run ended | 0 |
| Latency per call, median / 95th percentile / worst | 17.3 s / 22.3 s / 24.2 s |
| Spent by the buyer, net | 0.056 tUSD8 |


## What the soaks found, and what changed

The soak ran twice. The first run was the full 200 calls at 4 at a time, and it found a real capacity limit. The second run is the 60 call table above, after the fix.

| Run | Calls | Answered on time | Ended refunded | Stuck | Median latency |
| --- | --- | --- | --- | --- | --- |
| Before the fix | 200 | 163 (81.5%) | 37 | 0 | 18.3 s |
| After the fix | 60 | 58 (96.7%) | 2 | 0 | 17.3 s |

Before the fix, 18.5% of calls to an honest seller missed the 10 block promise at 4 at a time. The gateway stamped the request batch and the delivery batch one after the other, and each waited for its receipt, so under load they queued behind each other. Every late call was refunded automatically and no ticket was left open, which is the guarantee doing its job. The cause was still a throughput problem on our side, not the seller's.

The fix lets each listing and kind of batch anchor on its own, so a request anchor never holds up a delivery anchor. An earlier version of the soak also failed because the gateway held its transaction lock while waiting for receipts. That was fixed first by sending under the lock and waiting for receipts outside it.

Two calls still ended refunded in the 60 call run. The 200 call run has not been repeated on the new code, so the 96.7% figure comes from the smaller run. Treat it as an improvement we measured, not a capacity guarantee. At higher concurrency the gateway will still refund late calls rather than lose them.
