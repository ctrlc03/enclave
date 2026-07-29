#!/usr/bin/env bash
#
# Serve the WEFT client.
#
# Waits for the ciphernodes because the deploy that runs alongside them is what writes
# the contract addresses the client reads.

set -euo pipefail

WEFT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${WEFT_ROOT}"

echo "Waiting on ciphernodes to be ready..."
pnpm wait-on file:/tmp/weft_ciphernodes_ready

# The deploy rewrites interfold.config.yaml; mirror those addresses into the client's
# .env so a fresh devnet does not need manual copying.
./scripts/sync_client_env.sh

pnpm -C client dev
