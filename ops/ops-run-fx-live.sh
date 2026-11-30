#!/usr/bin/env bash
# Starts the FX listing live on Aevum testnet: FX seller, gateway (stamper on), collect bot.
# Keys come from /opt/data/tach/tach_env.txt and are never echoed.
set -euo pipefail
set -a; . /opt/data/tach/tach_env.txt; set +a
cd /workspace/tach
FX_LISTING=0xA683eda291282A45374Bd40934A2FFf0105096f8
RPC=https://rpc-test.qday.info
LOG=/opt/data/tach/logs
(cd sellers && PORT=8833 FAULT=honest RPC_URL=$RPC CHAIN_ID=44005 nohup node_modules/.bin/tsx src/fx.ts > $LOG/fx-seller.log 2>&1 &)
(cd gateway && PORT=8787 DB_PATH=/opt/data/tach/logs/gateway-live.db STAMPER=on STAMP_WAIT_MS=15000 RPC_URL=$RPC CHAIN_ID=44005 RATE_LIMIT_PER_MINUTE=30 GATEWAY_PRIVATE_KEY=$MY_PRIVATE_KEY FX_LISTING=$FX_LISTING FX_SELLER_URL=http://127.0.0.1:8833/answer nohup node_modules/.bin/tsx src/server.ts > $LOG/gateway-live.log 2>&1 &)
(cd sellers && GATEWAY_URL=http://127.0.0.1:8787 RPC_URL=$RPC CHAIN_ID=44005 SELLER_PRIVATE_KEY=$MY_PRIVATE_KEY LISTINGS=fx POLL_MS=1000 nohup node_modules/.bin/tsx src/collect-bot.ts > $LOG/collect-bot-live.log 2>&1 &)
echo started
