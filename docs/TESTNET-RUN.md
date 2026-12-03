# Testnet run: SessionVault, factory listing, buy, collect, refund

Aevum testnet, chain 44005. Run by the owner wallet with a throwaway agent key that was funded only for gas and then emptied.

Setup

- Owner deposited 2 tUSD8 into SessionVault `0xcEC46BB0D4A380955d451DBcb3412887924c6Ebf`.
- Test listing (now retired, not the live Atlas) created through TachFactory: `0x8D76D57D227FAC7d7EcB3a9C7d7B4d9c8e985f31`. Price 1 tUSD8, promise 20 blocks, ticket lifetime 60, collect window 60, fee 3%, compensation 100%. Owner acted as seller and gateway for this run.
- Seller posted a 2 tUSD8 bond.
- Agent session: 2 tUSD8 per call, 3 tUSD8 per day, allowlisted to the listing.

Results

- Ticket A: agent drew 1 tUSD8 from the vault, signed the EIP-712 ReceiveWithAuthorization, buy succeeded. Request stamped, delivery stamped one block later, collect paid the seller 0.97 tUSD8 and the fee recipient 0.03. On-time rate 100%.
- Ticket B: agent drew and bought, request stamped, no delivery. After settlement, refund returned 1 tUSD8 price plus 1 tUSD8 compensation to the agent. Bond dropped from 2 to 1.
- Cleanup: agent swept its 2 tUSD8 back to the owner. Unused bond (1 tUSD8) withdrawn. Vault balance 0.

Gaps

- The gateway here was the owner key, not the Phase 2 gateway. Stamps are not checked by a real gateway yet.
- Ticket B's refund waited about 135 blocks (about 2.5 minutes at ~1 block per second).
