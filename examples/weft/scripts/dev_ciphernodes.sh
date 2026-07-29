#!/usr/bin/env bash
#
# Deploy the local stack and bring up the ciphernode committee.
#
# Deployment happens before the nodes start so interfold.config.yaml holds the addresses
# that are actually on-chain — the nodes index events from those addresses and will sit
# idle if they are stale.

set -euo pipefail

WEFT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INTERFOLD_REPO_ROOT="$(cd "${WEFT_ROOT}/../.." && pwd)"
CONTRACTS="${WEFT_ROOT}/packages/weft-contracts"
SIGNAL_FILE=/tmp/weft_ciphernodes_ready

BFV_PRESET="${BFV_PRESET:-insecure-512}"
COMMITTEE="${COMMITTEE:-minimum}"

cd "${WEFT_ROOT}"
rm -f "${SIGNAL_FILE}"

cleanup() {
  echo "Cleaning up ciphernodes..."
  pkill -9 -f "interfold start" || true
  sleep 2
  pkill interfold || true
  exit 0
}
trap cleanup INT TERM

echo "Waiting for local evm node..."
pnpm wait-on tcp:localhost:8545

# Fresh node state for this deploy.
rm -rf .interfold/data .interfold/config

PRIVATE_KEY_CN1="0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"
PRIVATE_KEY_CN2="0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a"
PRIVATE_KEY_CN3="0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6"
PRIVATE_KEY_CN4="0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a"
PRIVATE_KEY_CN5="0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba"

interfold wallet set --name cn1 --private-key "$PRIVATE_KEY_CN1"
interfold wallet set --name cn2 --private-key "$PRIVATE_KEY_CN2"
interfold wallet set --name cn3 --private-key "$PRIVATE_KEY_CN3"
interfold wallet set --name cn4 --private-key "$PRIVATE_KEY_CN4"
interfold wallet set --name cn5 --private-key "$PRIVATE_KEY_CN5"

echo "Setting up ZK prover..."
interfold noir setup

# Circuits must come from this checkout, not from a release download.
#
# `interfold noir setup` fetches the circuits for the CLI's *released* version. When the
# node binary is built from a source tree that has moved on, the two disagree and the
# failure is deep and unhelpful: witness generation for the decryption-share circuit
# rejects parameters the binary supplies, every node fails identically, and the round
# dies at threshold decryption with `DecryptionInvalidShares`. That cost half a day
# once, because this sync used to skip in silence.
#
# So: if the CLI is built from this repo and local circuits are missing, stop.
CIRCUIT_SRC="${INTERFOLD_REPO_ROOT}/dist/circuits/${BFV_PRESET}/${COMMITTEE}"
CIRCUIT_DST="${WEFT_ROOT}/.interfold/noir/circuits/${BFV_PRESET}/${COMMITTEE}"

if [[ -f "${CIRCUIT_SRC}/recursive/dkg/pk/pk.json" ]]; then
  echo "Syncing circuits ${BFV_PRESET}/${COMMITTEE} from ${CIRCUIT_SRC}"
  mkdir -p "$(dirname "${CIRCUIT_DST}")"
  rm -rf "${CIRCUIT_DST}"
  cp -R "${CIRCUIT_SRC}" "${CIRCUIT_DST}"
else
  cat >&2 <<WARN

  ================================================================
  No locally built circuits at
    ${CIRCUIT_SRC}

  The ciphernodes would fall back to the release circuits fetched by
  \`interfold noir setup\`. If your \`interfold\` binary was built from this
  repo, those artifacts may not match it, and the round will fail at
  threshold decryption with DecryptionInvalidShares.

  Build them first (~30-60 min, once per preset/committee):

    pnpm build:circuits --preset ${BFV_PRESET} --committee ${COMMITTEE}

  Set WEFT_ALLOW_RELEASE_CIRCUITS=1 to proceed anyway.
  ================================================================

WARN

  if [[ "${WEFT_ALLOW_RELEASE_CIRCUITS:-}" != "1" ]]; then
    echo "Refusing to start ciphernodes with unverified circuits." >&2
    exit 1
  fi

  echo "WEFT_ALLOW_RELEASE_CIRCUITS=1 — continuing with release circuits." >&2
fi

echo "Deploying Interfold protocol + FLAggregator..."
pnpm -C "${CONTRACTS}" exec hardhat utils:clean-deployments --network localhost
USE_MOCKS=true pnpm -C "${CONTRACTS}" exec hardhat run scripts/deploy-local.ts --network localhost

read_node_address() {
  grep -A 1 "$1:" interfold.config.yaml | grep 'address:' | sed "s/.*address: *['\"]//;s/['\"].*//"
}

CN1=$(read_node_address cn1)
CN2=$(read_node_address cn2)
CN3=$(read_node_address cn3)
CN4=$(read_node_address cn4)
CN5=$(read_node_address cn5)

echo "Starting ciphernodes..."
interfold nodes up -v &

sleep 4

for address in "$CN1" "$CN2" "$CN3" "$CN4" "$CN5"; do
  pnpm -C "${CONTRACTS}" exec hardhat ciphernode:admin-add --ciphernode-address "$address" --network localhost
done

touch "${SIGNAL_FILE}"

wait
