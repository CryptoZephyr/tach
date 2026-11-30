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
