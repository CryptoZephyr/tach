# Tach repo rules

- Aevum is a Shanghai EVM. Keep solc 0.8.24 and `evm_version = "shanghai"`. No MCOPY, TSTORE or blob opcodes.
- Keys come only from env vars (`MY_PRIVATE_KEY`, `MY_PUBLIC_ADDRESS`). Never write keys to files. Run a secret scan before every commit.
- Throwaway test keys go to a scratch recovery dir, never into the repo, and funds go back to the treasury after each live run.
- eth_getLogs is capped at 1,000 blocks and there is no WebSocket, so watchers poll.
- Prose style for docs: no em dashes, plain words, no filler.
