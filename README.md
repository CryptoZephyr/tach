# Tach

Money-back guarantee for paid agent calls, built on QDay Aevum.

An AI agent buys a call from a seller by signing a tUSD8 authorization, so it pays no gas. The price waits in escrow. The seller gets paid only when the chain proves the answer arrived on time and passed the gateway's checks. If that proof never comes, anyone can trigger the refund: the agent gets the price back plus compensation from the seller's bond. There are no claims, disputes or arbiters.

Entry for the Aevum Builder Challenge #1 on DoraHacks. Submission deadline is 11 Dec 2026, 08:00 UTC.

## What a guaranteed call covers

1. Bad input is rejected before payment.
2. The answer arrives within the seller's promise, measured in Aevum blocks.
3. Every field the listing promised is present.
4. For checkable data, the answer matches the chain.

AI answer quality is not guaranteed. Timing and fields are.

## Repo layout

- `contracts/`: Foundry project. `CallGuarantee.sol` is the core escrow, bond and settlement contract.
- Build plan and tasks: kept in the Notion hub.
- `docs/`: design notes.

Gateway, seller services, owner app and provider portal land here as they are built.

## Run the tests

```bash
git clone --recurse-submodules https://github.com/CryptoZephyr/tach
cd tach/contracts
forge test
```

## Network

- Aevum testnet, chain 44005, RPC `https://rpc-test.qday.info`, explorer `https://explorer-test.qday.info`
- tUSD8 `0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals, EIP-3009
- Shanghai EVM: compile with solc 0.8.24 and `evm_version = "shanghai"`

## Background

The mechanism was proven live on testnet in the spike repo (`CryptoZephyr/Aevum-spike`, run S24), including honest deliveries, a lying seller, a missing field, a late answer, bad input and a dropped request.
