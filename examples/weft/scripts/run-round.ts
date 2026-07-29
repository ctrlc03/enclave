// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * End-to-end WEFT round against a local devnet.
 *
 * Three hospitals train a shared model without revealing patient data: each encrypts
 * its gradient vector under the committee's threshold key, the committee sums and
 * decrypts only the aggregate, and the SGD step is applied off-chain.
 *
 * Requires a running devnet with Interfold and FLAggregator deployed — see the README.
 */

import { InterfoldSDK } from '@interfold/sdk'
import { finishRound, resolveScaleFactor, startRound } from '@weft-e3/coordinator'
import { ParamSet, encryptGradients, getPreset, submitGradients } from '@weft-e3/sdk'
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

import { loadContracts, weftChain } from './lib/env'

// Anvil's default accounts — one fee payer, three hospitals.
const REQUESTER_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
// Accounts 6-8; 1-5 are the ciphernodes, so the roles stay on distinct addresses and
// match the hospitals the frontend offers.
const HOSPITAL_KEYS = [
  '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e',
  '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356',
  '0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97',
] as const

const MODEL_SIZE = 16
const PARAM_SET = ParamSet.InsecureThreshold512

/** Synthetic per-hospital gradients, deterministic so runs are comparable. */
function syntheticGradients(seed: number, size: number): Float32Array {
  const gradients = new Float32Array(size)
  for (let index = 0; index < size; index++) {
    gradients[index] = Math.sin(seed * 7.13 + index * 1.37) * 0.5
  }
  return gradients
}

async function main() {
  const contracts = loadContracts()
  const aggregatorAddress = contracts.e3Program
  const rpcUrl = process.env.WS_RPC_URL ?? 'ws://localhost:8545'
  const httpRpcUrl = process.env.RPC_URL ?? 'http://localhost:8545'
  const chain = weftChain()

  const preset = getPreset(PARAM_SET)
  const scaleFactor = resolveScaleFactor(PARAM_SET, HOSPITAL_KEYS.length)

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
    rpcUrl,
    chain,
    thresholdBfvParamsPresetName: preset.name,
    privateKey: REQUESTER_KEY,
  })

  console.log('\nRequesting E3 and waiting for the committee key...')
  const round = await startRound(sdk, {
    aggregatorAddress,
    numClients: HOSPITAL_KEYS.length,
    modelSize: MODEL_SIZE,
    paramSet: PARAM_SET,
    scaleFactor,
    mockComputeProvider: process.env.USE_MOCKS === 'true',
  })
  console.log(`E3 ${round.e3Id} active, committee key published`)

  const localGradients = HOSPITAL_KEYS.map((_, index) => syntheticGradients(index + 1, MODEL_SIZE))

  console.log('\nHospitals encrypting, proving and submitting gradients...')
  for (const [index, key] of HOSPITAL_KEYS.entries()) {
    const account = privateKeyToAccount(key)
    const walletClient = createWalletClient({ account, chain, transport: http(httpRpcUrl) })

    // Encryption is quick; the input-validity proof that follows takes ~90s per client.
    const submission = await encryptGradients(localGradients[index], round.publicKey, round, (stage) => console.log(`    ${stage}…`))
    const hash = await submitGradients(walletClient, round.e3Id, submission, aggregatorAddress, account.address)
    await sdk.waitForTransaction(hash)

    console.log(`  hospital ${index + 1}: ${submission.ciphertext.length} bytes ciphertext + ${submission.proof.length} bytes proof`)
  }

  console.log('\nWaiting for homomorphic aggregation and threshold decryption...')
  const globalWeights = new Float32Array(MODEL_SIZE)
  const result = await finishRound(sdk, round, globalWeights)

  // The aggregate is the only thing that was ever decrypted; compare it against the
  // mean we could have computed if the hospitals had shared their gradients.
  const expected = new Float32Array(MODEL_SIZE)
  for (let index = 0; index < MODEL_SIZE; index++) {
    expected[index] = localGradients.reduce((sum, g) => sum + g[index], 0) / localGradients.length
  }

  let maxError = 0
  for (let index = 0; index < MODEL_SIZE; index++) {
    maxError = Math.max(maxError, Math.abs(result.aggregatedGradients[index] - expected[index]))
  }

  console.log(`\nAggregate recovered. Max error vs plaintext mean: ${maxError.toExponential(2)}`)
  console.log(`Quantization bound (1/S): ${(1 / scaleFactor).toExponential(2)}`)
  console.log(`First weights after the SGD step: ${Array.from(result.newWeights.slice(0, 4)).join(', ')}`)

  if (maxError > 1 / scaleFactor) {
    throw new Error(`aggregate error ${maxError} exceeds the quantization bound ${1 / scaleFactor}`)
  }
}

await main()
