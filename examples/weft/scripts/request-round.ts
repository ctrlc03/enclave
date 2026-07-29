// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * Open a WEFT round and wait for it to finish.
 *
 * Unlike `run-round.ts`, this does NOT submit any gradients: the hospitals do that
 * from the browser. Run this, then open the client and connect as each hospital.
 *
 * Requires a running devnet (`pnpm dev:all`).
 */

import { InterfoldSDK } from '@interfold/sdk'
import { finishRound, resolveScaleFactor, startRound } from '@weft-e3/coordinator'
import { ParamSet, getPreset } from '@weft-e3/sdk'
import { privateKeyToAccount } from 'viem/accounts'

import { loadContracts, weftChain } from './lib/env'

/** Anvil account 0 — the deploy mints the fee token to it, so it can pay for a round. */
const REQUESTER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'

const MODEL_SIZE = Number(process.env.MODEL_SIZE ?? 16)
const NUM_CLIENTS = Number(process.env.NUM_CLIENTS ?? 3)
const PARAM_SET = ParamSet.InsecureThreshold512

async function main() {
  const contracts = loadContracts()

  const preset = getPreset(PARAM_SET)
  const scaleFactor = resolveScaleFactor(PARAM_SET, NUM_CLIENTS)

  console.log(`Preset ${preset.name}: t=${preset.plaintextModulus}, ${preset.degree} slots`)
  console.log(`Scale factor S=${scaleFactor} → gradient precision ±${(1 / scaleFactor).toFixed(6)}`)
  if (!preset.secure) {
    console.log('WARNING: insecure development preset — do not use outside a local devnet')
  }

  const sdk = InterfoldSDK.create({
    contracts: {
      interfold: contracts.interfold,
      ciphernodeRegistry: contracts.ciphernodeRegistry,
      feeToken: contracts.feeToken,
    },
    rpcUrl: process.env.WS_RPC_URL ?? 'ws://localhost:8545',
    chain: weftChain(),
    thresholdBfvParamsPresetName: preset.name,
    privateKey: REQUESTER_KEY,
  })

  console.log('\nRequesting E3 — committee formation and DKG take a few minutes...')
  const round = await startRound(sdk, {
    aggregatorAddress: contracts.e3Program,
    numClients: NUM_CLIENTS,
    modelSize: MODEL_SIZE,
    paramSet: PARAM_SET,
    scaleFactor,
    mockComputeProvider: process.env.USE_MOCKS === 'true',
  })

  console.log(`\nE3 ${round.e3Id} is live. The committee key is published.`)
  console.log('Open http://localhost:3000 and connect as each hospital to submit gradients.')
  console.log(`Waiting for ${NUM_CLIENTS} submissions, then aggregation and decryption...\n`)

  const globalWeights = new Float32Array(MODEL_SIZE)
  const result = await finishRound(sdk, round, globalWeights)

  console.log('Aggregate decrypted.')
  console.log(
    `  first gradients: ${Array.from(result.aggregatedGradients.slice(0, 4))
      .map((g) => g.toFixed(5))
      .join(', ')}`,
  )
  console.log(
    `  first weights:   ${Array.from(result.newWeights.slice(0, 4))
      .map((w) => w.toFixed(5))
      .join(', ')}`,
  )
}

await main()
