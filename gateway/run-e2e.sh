#!/bin/bash
# E2E: boot tach-gateway wired to Neon Postgres (Neon env + Neon Postgres store)
cd /workspace/tach/gateway || exit 1
export DATABASE_URL="$(grep '^DATABASE_URL' /workspace/tach/.env.local | cut -d= -f2- | tr -d '"')"
export DATABASE_URL_UNPOOLED="$(grep '^DATABASE_URL_UNPOOLED' /workspace/tach/.env.local | cut -d= -f2- | tr -d '"')"
export NEON_BRANCH=production
export NEON_BRANCH_ID=br-old-resonance-bep3ia94
export GATEWAY_PRIVATE_KEY='0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'
export ATLAS_LISTING='0x8D76D57D227FAC7d7EcB3a9C7d7B4d9c8e985f31'
export LUMEN_LISTING='0x8D76D57D227FAC7d7EcB3a9C7d7B4d9c8e985f31'
export RPC_URL='https://rpc-test.qday.info'
export PORT=8787
echo "=== env (masked) ==="
env | grep -E '^(DATABASE_URL|NEON_BRANCH|NEON_BRANCH_ID|GATEWAY_PRIVATE_KEY|PORT)=' | cut -c1-90
echo "=== starting ==="
exec npx tsx src/server.ts
