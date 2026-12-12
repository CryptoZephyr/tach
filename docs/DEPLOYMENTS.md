# Deployments

## Aevum testnet (chain 44005)

| Contract | Address | Deployed in | Notes |
|---|---|---|---|
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483` | Existing token, not deployed by us | Existing token, 6 decimals, EIP-3009 |
| TachFactory | `0xD2a33034b37E8dBDA28B2959fFbb60aFc4311d8C` | block 4885900, tx `0x6785258650370557fffb4b52e1291d4057cc39d037a7cf9d8c0f9777ba6e56cf` | Permissionless listings, timelocked witness rotation. Fee recipient `0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0` |
| SessionVault | `0xcEC46BB0D4A380955d451DBcb3412887924c6Ebf` | block 4540640, tx `0xb92912b291d145f9b45a6aebddd9dd03bbac3271d496ddfccd268a7c4bcab80c` | Owner `0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0`. Verified on Blockscout |

Explorer: https://explorer-test.qday.info/address/0xD2a33034b37E8dBDA28B2959fFbb60aFc4311d8C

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

Created through TachFactory on 4 Dec 2026 by a seller wallet that is not the gateway wallet. The seller is `0xA6E4dA59AC5Aa505d0A3E0D2a2Fec6f8F5F1EcE5`. The gateway and fee recipient is `0xB3d77D3058ee580bD28ba9C4b69281424f7eF7F0`. Each listing uses tUSD8, has a 0.5 tUSD8 bond, a ticket lifetime of 30 blocks, a collect window of 30 blocks, 100% compensation and a 3% fee. These are the live listings the gateway serves and the app shows. They start with an empty record.

| Listing | Address | Price | Promise | Created | Tx |
|---|---|---|---|---|---|
| Atlas | 0x67f73d1fCdbE4539B8560079B08A6AfDD55Bb53A | 0.001 | 10 blocks | block 4885960 | 0xca301a1be5fc0de1655b01dc82aa3ce3ce69959f18f24820d9d5b008c800f754 |
| Lumen | 0xa1c2Ec201127E49a02A1a8A333C702c7D224Ab9a | 0.002 | 20 blocks | block 4885978 | 0x187bb05920726cca25305e4708deea8305bf37e422932ce73ae4a764b91c4e2c |
| FX (Frankfurter) | 0x5335aa5e0923e45D60eD6FB712417EEC53535fB5 | 0.005 | 10 blocks | block 4885990 | 0xef1ab6dc37bf31d901a7b11c9be09c343b252067d0fd3513c81dd733142df5c6 |

Two more live listings sit outside that set, because they have different terms and different sellers.

| Listing | Address | Price | Promise | Lifetime and collect window | Seller | Tx |
|---|---|---|---|---|---|---|
| Brief (the cascade) | 0x2baAB2f8d8B146Ffa7Dd9eF92e43B37bbEa89610 | 0.0055 | 40 blocks | 120 and 120 blocks | 0xEE8Aa43236BB44423125Ad2d783a9E2b9eb9aCF8 | create 0x4bdb2bedb28eb0c374517aeec759e98acd59cf8f7fb19ab4af8637bcb5b6fb6c, bond 0xedf82c4feb5455e033ac2b214feb5834abce1c3f23428ec804c82213d9472161 |
| fx-mirror (self-registered test) | 0x7DBE009B0b4FE1de962dbD28BA60f782785CF278 | 0.001 | 15 blocks | 30 and 30 blocks | 0x11fe03BCcf84B90d211afF4966E2584b20ad89Bb | create 0x4fac65622f53088c5f260b3424a3901a53390471a942225121c21d7563eb80fb, block 4886598 |

Brief started with a 0.05 tUSD8 bond and was topped up to 0.1445 tUSD8 on 12 Dec (add-bond tx `0x8419d73cf60ef6ae659bd4c2a0bca62c73a3ac530e5f2dfcee8698596382aba4`) so judges can run more calls at once. It pays 100% compensation and a 3% fee. It buys its input from the FX listing through the gateway, so a call to it makes two tickets. See [CASCADE.md](CASCADE.md). fx-mirror was made by a throwaway seller wallet to prove self-serve registration, has 100% compensation, a 3% fee and a small bond (0.046 tUSD8 at the last read), and is shown in the app as registered by its seller. The longer windows on Brief mean a refund on it takes about five minutes to land.

Source verification on Blockscout: the factory, Atlas, Lumen, FX, fx-mirror, Brief and SessionVault are all verified.

The FX listing guarantees timing and the response fields only. The rate is not checked against the chain. Lumen guarantees timing and fields, not answer quality.

## Retired listings

These were used for development and fault tests, so their on-chain record mixes real calls with deliberate failures. They are no longer served by the gateway or shown in the app. The 3 Dec listings were live demo listings. Their contracts had no witness timelock, so they were replaced.

| Listing | Address | Notes |
|---|---|---|
| Atlas (first) | 0x8289b94d31c6067a17c9c45ff5066194ef34ba78 | 0.001, 10 blocks, created in block 4796554 |
| Lumen (first) | 0xdf0d3ef4d3e99b813940a5fcf31dc02e21f1dd1a | 0.002, 20 blocks, created in block 4798084 |
| FX (first) | 0xA683eda291282A45374Bd40934A2FFf0105096f8 | 0.005, 10 blocks, created in block 4545490. 4 collected and 14 refunded, mostly deliberate fault tests |
| Atlas (2nd, 3 Dec) | 0x9F1E152e1B2feBd363B069F613aF48ff526a3c13 | Seller and gateway were the same wallet. Paused and bond withdrawn on 4 Dec when the timelocked contract replaced it. Old factory `0x9fF69E75CE02389d25337cc97D49acc15b982ce3` |
| Lumen (2nd, 3 Dec) | 0x7c2d5e5aa7E065972d4d1447A3d00E43370B291d | Same as above |
| FX (2nd, 3 Dec) | 0x2e4153F3a3B1a51368AbD355E677f8Ad8FF027f5 | Same as above |
| Test listing | 0x8D76D57D227FAC7d7EcB3a9C7d7B4d9c8e985f31 | Used for the run in TESTNET-RUN.md, bond withdrawn |
