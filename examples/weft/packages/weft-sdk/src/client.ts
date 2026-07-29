// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { encryptVectorAndGenInputs } from '@interfold/sdk'
import { encodeAbiParameters, type WalletClient } from 'viem'

import { encodeGradients, quantizeBound, validateOverflowInvariant } from './encoding'
import { assertPresetMatchesRuntime, type ParamSetId } from './params'
import { generateBoundsProof, type ProveStage } from './prove'
import { FL_AGGREGATOR_ABI } from './abi'

/** Round parameters a client needs in order to encode compatibly with everyone else. */
export interface RoundParams {
  e3Id: bigint
  numClients: number
  modelSize: number
  scaleFactor: number
  paramSet: ParamSetId
}

/** A ciphertext plus the proof that it encodes in-range gradients. */
export interface EncryptedSubmission {
  ciphertext: Uint8Array
  /** Folded input-validity proof, verified by `FLAggregator.publishInput`. */
  proof: Uint8Array
}

/**
 * Clamp, quantize, encrypt and prove a gradient vector.
 *
 * The result is a single serialized BFV ciphertext plus a proof that it encodes
 * gradients inside the round's clamp. WEFT v1 puts the whole model in one ring, so
 * `gradients.length` may not exceed the preset's degree.
 *
 * Proving is slow -- roughly a minute and a half on the dev preset, dominated by the
 * final fold -- so pass `onStage` and show the user what is happening.
 *
 * @param gradients Flat gradient vector, one value per model parameter
 * @param publicKey Committee public key from the `CommitteePublished` event
 * @param round The round parameters fixed by `FLAggregator.validate`
 */
export async function encryptGradients(
  gradients: ArrayLike<number>,
  publicKey: Uint8Array,
  round: RoundParams,
  onStage?: (stage: ProveStage) => void,
): Promise<EncryptedSubmission> {
  const preset = await assertPresetMatchesRuntime(round.paramSet)

  // Re-check the invariant client-side: the contract enforces it at request time, but a
  // client that encodes against different parameters silently corrupts the aggregate.
  validateOverflowInvariant(preset.plaintextModulus, round.numClients, quantizeBound(round.scaleFactor))

  if (gradients.length !== round.modelSize) {
    throw new Error(`round expects ${round.modelSize} gradients, got ${gradients.length}`)
  }

  const encoded = encodeGradients(gradients, preset.degree, round.scaleFactor, preset.plaintextModulus)
  const { encryptedData, circuitInputs } = await encryptVectorAndGenInputs(encoded, publicKey, preset.name)

  const { proof } = await generateBoundsProof(circuitInputs as unknown as Record<string, unknown>, {
    // With the clamp G = 1.0, the largest quantized gradient is exactly S.
    maxGradInt: round.scaleFactor,
    plaintext: { plaintextModulus: preset.plaintextModulus, qModTCentered: preset.qModTCentered },
    onStage,
  })

  return { ciphertext: encryptedData, proof }
}

/**
 * Submit an encrypted gradient vector and its validity proof.
 *
 * @returns The transaction hash
 */
export async function submitGradients(
  walletClient: WalletClient,
  e3Id: bigint,
  submission: EncryptedSubmission,
  aggregatorAddress: `0x${string}`,
  account: `0x${string}`,
): Promise<`0x${string}`> {
  // publishInput takes (proof, ciphertext); only the ciphertext is re-emitted on-chain.
  const data = encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }], [toHex(submission.proof), toHex(submission.ciphertext)])

  return walletClient.writeContract({
    address: aggregatorAddress,
    abi: FL_AGGREGATOR_ABI,
    functionName: 'publishInput',
    args: [e3Id, data],
    chain: walletClient.chain,
    account,
  })
}

export function toHex(bytes: Uint8Array): `0x${string}` {
  return `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}
