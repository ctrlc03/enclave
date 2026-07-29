// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { loadContracts } from '../scripts/lib/env'

export function getProgramRunnerConfig() {
  return {
    /** Where `interfold program start` listens. */
    PROGRAM_RUNNER_URL: process.env.PROGRAM_RUNNER_URL || 'http://127.0.0.1:13151',
    /** Where the secure process posts its result back. */
    CALLBACK_URL: process.env.CALLBACK_URL || 'http://127.0.0.1:8080',
  }
}

/**
 * Contract addresses plus the operator key.
 *
 * Addresses fall back to `interfold.config.yaml`, which the deploy rewrites, so a
 * devnet needs no manual wiring. The key has no default: publishing output is a
 * privileged action and should be explicit.
 */
export function getCheckedEnvVars() {
  const contracts = loadContracts()

  const privateKey = process.env.PRIVATE_KEY
  if (!privateKey) {
    throw new Error('Missing PRIVATE_KEY — the operator key used to publish ciphertext output')
  }

  return {
    RPC_URL: process.env.WS_RPC_URL || 'ws://localhost:8545',
    INTERFOLD_ADDRESS: contracts.interfold,
    REGISTRY_ADDRESS: contracts.ciphernodeRegistry,
    FEE_TOKEN_ADDRESS: contracts.feeToken,
    E3_PROGRAM_ADDRESS: contracts.e3Program,
    PRIVATE_KEY: privateKey,
    ...getProgramRunnerConfig(),
  }
}
