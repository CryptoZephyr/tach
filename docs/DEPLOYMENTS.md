# Deployments

## Aevum testnet (chain 44005)

| Contract | Address | Notes |
|---|---|---|
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` | Existing token, 6 decimals, EIP-3009 |
| TachFactory | `0x9fF69E75CE02389d25337cc97D49acc15b982ce3` | Permissionless listings. Fee recipient `0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0` |
| SessionVault | `0xcEC46BB0D4A380955d451DBcb3412887924c6Ebf` | Owner `0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0`. Verified on Blockscout |

Explorer: https://explorer-test.qday.info/address/0x9fF69E75CE02389d25337cc97D49acc15b982ce3 (verified, Blockscout)

Deploy command (keys from env only):

```bash
cd contracts
forge script script/Deploy.s.sol:Deploy --rpc-url https://rpc-test.qday.info --broadcast
```

SessionVault deploy command:

```bash
cd contracts
forge script script/DeploySessionVault.s.sol:DeploySessionVault --rpc-url https://rpc-test.qday.info --broadcast
```

## Listings (Aevum testnet, chain 44005)

Created through TachFactory, seller and gateway are the same wallet. Each listing uses tUSD8.

| Listing | Address | Price | Promise | Lifetime | Compensation | Fee | Bond | Tx |
|---|---|---|---|---|---|---|---|---|
| Atlas | 0x8289b94d31c6067a17c9c45ff5066194ef34ba78 | 0.001 | 10 blocks | 30 | 100% | 3% | 0.5 | created in block 4796554, tx 0x3aa1786b7d0ca5882918732d466495564e898fd2a9d9d59c9b3a98ac51bfbd77, verified on Blockscout |
| Test listing (retired) | 0x8D76D57D227FAC7d7EcB3a9C7d7B4d9c8e985f31 | 1 | 20 blocks | 60 | 100% | 3% | 0 | used for the run in TESTNET-RUN.md, bond withdrawn, not served by the gateway |
| Lumen | 0xdf0d3ef4d3e99b813940a5fcf31dc02e21f1dd1a | 0.002 | 20 blocks | 30 | 100% | 3% | 0.5 | created in block 4798084, tx 0xb3c77f970efe89ddcad71083fcd36ef2ab490eca2b6ceb466157258b5ded3283, verified on Blockscout |
| FX (Frankfurter) | 0xA683eda291282A45374Bd40934A2FFf0105096f8 | 0.005 | 10 blocks | 30 | 100% | 3% | 0.5 | created in block 4545490, bond added in the same session |

The FX listing guarantees timing and the response fields only. The rate is not checked against the chain.
