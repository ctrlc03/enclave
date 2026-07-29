#!/usr/bin/env bash
#
# Bring up the whole local WEFT stack: anvil, ciphernodes (with a fresh deploy), the
# dev-mode secure process, the coordination server, and the frontend.
#
# Order is handled by the scripts themselves — dev_ciphernodes.sh touches a ready file
# that the program server and frontend wait on. Expect ~5 minutes before a round can
# accept inputs; the DKG is the slow part.
#
# Once it's up: open http://localhost:3000 and run `pnpm demo:request` in another
# shell to open a round for the hospitals to join.

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

pnpm concurrently \
  --names "EVM,CIPHER,PROGRAM,SERVER,CLIENT" \
  --prefix-colors "cyan,magenta,green,yellow,blue" \
  --kill-others-on-fail \
  "anvil --host 0.0.0.0 --chain-id 31337 --block-time 1 --mnemonic 'test test test test test test test test test test test junk' --silent" \
  "./scripts/dev_ciphernodes.sh" \
  "./scripts/dev_program.sh" \
  "./scripts/dev_server.sh" \
  "./scripts/dev_frontend.sh"
