#!/usr/bin/env bash
#
# Run the WEFT secure process locally.
#
# `program.dev: true` in interfold.config.yaml means this hosts `fhe_processor` directly
# (crates/support-scripts/dev) instead of proving it in the RISC Zero zkVM. The FHE
# aggregation and threshold decryption are real; only the proof is mocked.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

echo "interfold rev = $(interfold rev)"
echo "Waiting on ciphernodes to be ready..."
pnpm wait-on file:/tmp/weft_ciphernodes_ready

interfold program start
