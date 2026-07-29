#!/usr/bin/env bash
#
# Run the WEFT coordination server.
#
# Waits for the ciphernodes because the deploy that runs alongside them writes the
# addresses this reads from interfold.config.yaml.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

echo "Waiting on ciphernodes to be ready..."
pnpm wait-on file:/tmp/weft_ciphernodes_ready

# Anvil account 0 — the same operator that deploys and requests rounds on a devnet.
export PRIVATE_KEY="${PRIVATE_KEY:-0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80}"

exec pnpm tsx server/index.ts
