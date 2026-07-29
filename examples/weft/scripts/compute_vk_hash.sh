#!/usr/bin/env bash
#
# Compute the fold circuit's expected inner-key hash.
#
# Paste the result into circuits/bin/fold/src/main.nr as
# WEFT_FOLD_EXPECTED_KEY_HASH_INSECURE (or _SECURE, for the secure preset), then
# recompile. Requires scripts/compile_circuits.sh to have run first.

set -euo pipefail

WEFT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO="$(cd "$WEFT/../.." && pwd)"
T="$REPO/circuits/bin/threshold/target"

VK=(
  "$T/user_data_encryption.vk_recursive_hash"
  "$WEFT/circuits/bin/weft/target/weft.vk_recursive_hash"
  "$T/user_data_encryption_ct0.vk_recursive_hash"
  "$T/user_data_encryption_ct1.vk_recursive_hash"
)

for f in "${VK[@]}"; do
  [[ -f "$f" ]] || { echo "missing $f (run pnpm compile:circuits first)" >&2; exit 1; }
done

(cd "$REPO" && cargo run -q -p e3-zk-helpers --bin compute-vk-hash -- "${VK[@]}")
