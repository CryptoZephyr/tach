# Cascading guarantees

A guarantee on one call is useful. It stops being enough when the seller is itself an agent that buys its own inputs. If the supplier is late, the seller is late, the seller pays its buyer, and nobody pays the seller. Tach's cascade fixes that. The seller buys its inputs through Tach too, so a miss one step down becomes money one step up.

## The example on testnet

Brief sells a one-line exchange-rate brief. To write it, Brief buys the rate from the FX listing through the same gateway. So there are two Tach tickets in a chain.

| Hop | Buyer | Seller | Price | Promise | If late |
|-----|-------|--------|-------|---------|---------|
| 1 | a buyer agent with a vault budget | Brief | 0.0055 tUSD8 | about 40 seconds (40 blocks) | refund + 100% from Brief's bond |
| 2 | Brief | FX | 0.0050 tUSD8 | about 10 seconds (10 blocks) | refund + 100% from FX's bond |

Brief's listing is [`0x2baAB2f8d8B146Ffa7Dd9eF92e43B37bbEa89610`](https://explorer-test.qday.info/address/0x2baAB2f8d8B146Ffa7Dd9eF92e43B37bbEa89610). It was made through the factory by its own wallet, which is not the gateway wallet. It is created in [`0x4bdb2bed...b5b6fb6c`](https://explorer-test.qday.info/tx/0x4bdb2bedb28eb0c374517aeec759e98acd59cf8f7fb19ab4af8637bcb5b6fb6c) and bonded in [`0xedf82c4f...9472161`](https://explorer-test.qday.info/tx/0xedf82c4feb5455e033ac2b214feb5834abce1c3f23428ec804c82213d9472161).

The buyer agent runs from `agent/src/cascade.ts`. It draws its budget from a [SessionVault](../contracts/src/SessionVault.sol), buys on its own, and sweeps any refund back to the vault. The vault was made by a separate owner wallet, and the agent can draw only for the Brief listing, at most 0.01 per call.

## Run 1: everything works

The agent drew 0.0055 from the vault and asked for USD/EUR. It got the answer in 22.7 seconds.

- Hop 1 ticket `0xb3bebc2fcb2345063e378b23be5b67f1522b404efd524b27e5239e6f158a69d0`: paid.
- Hop 2 ticket `0x2911657983ddc00238077a61eba4d5485ebcd120fbf57db9bfa64846b41cd157`: delivered and paid to FX.
- Brief kept 0.000335 tUSD8: 0.0055 minus the 3% fee, minus the 0.005 it paid FX.

## Run 2: the supplier misses

FX was made slow, so it passed its 10 second promise. The gateway refunded Brief on hop 2. Brief then failed its own call, and the gateway refunded the buyer agent on hop 1. The agent never got an answer and never lost money.

- Hop 1 ticket `0xf347c8fe816043b329346efddf91b71deaafe222f7fccd24a6c48e88c5d68c13`: refunded.
- Hop 2 ticket `0x101162afcf82fecd648fdeb7ccf4689cc4840c2f14e53c03f660ea079eefa7c1`: refunded in block 5114428, price plus 0.005 compensation.

Who gained and lost, in tUSD8:

| Account | Change |
|---------|--------|
| Buyer vault | +0.005500 (the compensation. The price came back) |
| Brief wallet | +0.005000 |
| Brief bond | -0.005500 |
| FX bond | -0.005000 |

Brief took 0.005 from FX's bond and paid 0.0055 out of its own. Its net loss on the miss was 0.0005, its margin, and not the 0.0055 it would have owed with no cascade. The four changes add up to zero.

Why this works is arithmetic. A miss pays the buyer the price back plus a compensation, and compensation is 100% of the price on both listings. The middle agent breaks even when what it receives from its supplier is at least what it pays its own buyer. That needs the supplier's price to be close to its own. Here 0.005 comes in and 0.0055 goes out, so it loses the 0.0005 difference. A seller who sets its price far above its supplier's takes a bigger loss.

## What this does not claim

- Each hop is an ordinary ticket. The gateway links them through the ticket id Brief returns. It is not one atomic transaction.
- The agent saw the failure after 31 seconds, but the hop 1 refund landed 4 minutes 47 seconds after the purchase (block 5114349 to block 5114632, refund transaction `0x206993b5341e90ff6b8638b84fb961342e9f69388522be5404648fd78e2d55f4`). Brief's ticket lifetime and collect window are 120 blocks each, and a refund waits for both. The hop 2 refund, on FX's shorter windows, landed after 74 blocks (`0x9f0ab6d1367a3ad38b7d0d92944c3cd91a52db6e06abb6372ea31f248d31297b`). A new Brief listing with shorter windows would refund faster. The listing is fixed once made, so this one stays as it is.
- The agent waits for the refund and then sweeps it to the vault. The listings pay the agent address, not the vault, so the sweep is an SDK step.
- All three parties are ours. Brief, its supplier FX and the buyer agent run on our infrastructure, so this shows the mechanism works and not that outsiders use it.
- The gateway is still the witness for both hops. Nothing here removes that trust assumption.
- Brief's rate comes from FX and is not checked against the chain.
- One buy in about ten failed on its first try during timing tests, with nothing charged. If the same thing happens inside Brief, Brief fails its own call and the buyer is refunded, which is the safe outcome.

## Running it

```
AGENT_PRIVATE_KEY=0x.. VAULT=0x.. BRIEF_WALLET=0x.. npx tsx agent/src/cascade.ts USD/EUR
```

`agent/src/setup-cascade.ts` makes the throwaway owner, agent and vault. The seller code is `sellers/src/brief.ts`, and `gateway/test/brief.test.ts` covers it.
