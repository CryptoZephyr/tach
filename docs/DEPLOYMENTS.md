# Deployments

## Aevum testnet (chain 44005)

| Contract | Address | Deployed in | Notes |
|---|---|---|---|
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` | Existing token, not deployed by us | Existing token, 6 decimals, EIP-3009 |
| TachFactory | `0x9fF69E75CE02389d25337cc97D49acc15b982ce3` | block 4540233, tx `0xb9889979e3214e230772a9c971935975f9b92cdbf1f9ffc8ad3c674544acd697` | Permissionless listings. Fee recipient `0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0` |
| SessionVault | `0xcEC46BB0D4A380955d451DBcb3412887924c6Ebf` | block 4540640, tx `0xb92912b291d145f9b45a6aebddd9dd03bbac3271d496ddfccd268a7c4bcab80c` | Owner `0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0`. Verified on Blockscout |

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

Created through TachFactory on 3 Dec 2026. Seller, gateway and fee recipient are the same wallet. Each listing uses tUSD8, has a 0.5 tUSD8 bond, a ticket lifetime of 30 blocks, a collect window of 30 blocks, 100% compensation and a 3% fee. All are verified on Blockscout. These are the live listings the gateway serves and the app shows. They start with an empty record.

| Listing | Address | Price | Promise | Created | Tx |
|---|---|---|---|---|---|
| Atlas | 0x9F1E152e1B2feBd363B069F613aF48ff526a3c13 | 0.001 | 10 blocks | block 4806035 | 0xcae95a4eede84730f433888ca0f7d8572ffc8613a4a629c53228586bc588552a |
| Lumen | 0x7c2d5e5aa7E065972d4d1447A3d00E43370B291d | 0.002 | 20 blocks | block 4806041 | 0xcfa509212dbfc892778adba7fec2f7c0340214e181a3840590994507dd5b3cc6 |
| FX (Frankfurter) | 0x2e4153F3a3B1a51368AbD355E677f8Ad8FF027f5 | 0.005 | 10 blocks | block 4806055 | 0xe4edba34e42e577f78ccf54641d828044de78f176bf56c6fabdef0b94b044ee4 |

The FX listing guarantees timing and the response fields only. The rate is not checked against the chain. Lumen guarantees timing and fields, not answer quality.

## Retired listings

These were used for development and fault tests, so their on-chain record mixes real calls with deliberate failures. They are no longer served by the gateway or shown in the app.

| Listing | Address | Notes |
|---|---|---|
| Atlas (first) | 0x8289b94d31c6067a17c9c45ff5066194ef34ba78 | 0.001, 10 blocks, created in block 4796554 |
| Lumen (first) | 0xdf0d3ef4d3e99b813940a5fcf31dc02e21f1dd1a | 0.002, 20 blocks, created in block 4798084 |
| FX (first) | 0xA683eda291282A45374Bd40934A2FFf0105096f8 | 0.005, 10 blocks, created in block 4545490. 4 collected and 14 refunded, mostly deliberate fault tests |
| Test listing | 0x8D76D57D227FAC7d7EcB3a9C7d7B4d9c8e985f31 | Used for the run in TESTNET-RUN.md, bond withdrawn |
