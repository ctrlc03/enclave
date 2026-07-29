// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * Input-validity proving, in the browser.
 *
 * Five proofs go into one submission:
 *
 * ```text
 *   ct0 ─┐
 *   ct1 ─┴─> user_data_encryption ─┐
 *   weft (gradient bounds) ────────┴─> fold ──> on-chain
 * ```
 *
 * `user_data_encryption` proves the ciphertext is a well-formed BFV encryption of some
 * plaintext; `weft` proves that plaintext is inside the round's gradient clamp. Neither
 * is worth anything alone — the fold binds them by checking both refer to the same
 * ciphertext and the same plaintext, and that is what the contract verifies.
 *
 * Every proof is generated locally. The gradients never leave the page in any form a
 * third party could read, which is the property the whole example exists to demonstrate.
 */

import { Barretenberg, UltraHonkBackend } from '@aztec/bb.js'
import { Noir, type CompiledCircuit, type InputMap } from '@noir-lang/noir_js'

import foldCircuit from '../../../circuits/bin/fold/target/weft_fold.json'
import weftCircuit from '../../../circuits/bin/weft/target/weft.json'
import userDataEncryptionCircuit from '../../../../../circuits/bin/threshold/target/user_data_encryption.json'
import userDataEncryptionCt0Circuit from '../../../../../circuits/bin/threshold/target/user_data_encryption_ct0.json'
import userDataEncryptionCt1Circuit from '../../../../../circuits/bin/threshold/target/user_data_encryption_ct1.json'

import { deriveGradientWitness, signedToField, type PlaintextParams } from './witness'

/** Stage of the proving pipeline, so callers can narrate a slow operation. */
export type ProveStage = 'starting' | 'encryption' | 'bounds' | 'binding' | 'folding'

export interface ProveOptions {
  /** The round's clamp, `round(G * S)`. */
  maxGradInt: number
  /** Plaintext modulus and centered `q mod t` for the active preset. */
  plaintext: PlaintextParams
  /** Called as the pipeline advances; proving takes long enough to need feedback. */
  onStage?: (stage: ProveStage) => void
}

// Barretenberg loads a large WASM module and SRS; re-initialising per proof would
// dominate the runtime, so the instance is cached for the page's lifetime.
let bbApi: Barretenberg | null = null
let bbApiInit: Promise<Barretenberg> | null = null

async function getBBApi(): Promise<Barretenberg> {
  if (bbApi) return bbApi
  if (bbApiInit) return bbApiInit

  bbApiInit = (async () => {
    try {
      const api = await Barretenberg.new()
      await api.initSRSChonk(2 ** 21)
      bbApi = api
      return api
    } finally {
      bbApiInit = null
    }
  })()

  return bbApiInit
}

/** Release the Barretenberg instance and its WASM memory. */
export function destroyBBApi(): void {
  void bbApi?.destroy()
  bbApi = null
}

function proofToFields(proof: Uint8Array): string[] {
  const fields: string[] = []
  for (let index = 0; index < proof.length; index += 32) {
    const chunk = proof.slice(index, index + 32)
    fields.push(`0x${Array.from(chunk, (byte) => byte.toString(16).padStart(2, '0')).join('')}`)
  }
  return fields
}

async function execute(circuit: unknown, inputs: Record<string, unknown>) {
  return new Noir(circuit as CompiledCircuit).execute(inputs as InputMap)
}

/**
 * Prove that an encrypted gradient vector is inside the round's clamp.
 *
 * @param circuitInputs The witness bundle from `encryptVectorAndGenInputs`.
 * @returns The fold proof, ready to pass to `FLAggregator.publishInput`.
 */
export async function generateBoundsProof(
  circuitInputs: Record<string, unknown>,
  options: ProveOptions,
): Promise<{ proof: Uint8Array; publicInputs: string[] }> {
  const report = options.onStage ?? (() => {})

  report('starting')
  const api = await getBBApi()

  const k1 = circuitInputs.k1 as { coefficients: string[] }
  const witness = deriveGradientWitness(k1.coefficients, options.maxGradInt, options.plaintext)

  const maxGradInt = BigInt(options.maxGradInt).toString()
  const quotientBound = witness.quotientBound.toString()

  // --- The two ciphertext halves, proved independently ---
  report('encryption')
  const { witness: ct0Witness } = await execute(userDataEncryptionCt0Circuit, {
    pk0is: circuitInputs.pk0is,
    ct0is: circuitInputs.ct0is,
    u: circuitInputs.u,
    e0: circuitInputs.e0,
    e0is: circuitInputs.e0is,
    e0_quotients: circuitInputs.e0_quotients,
    k1: circuitInputs.k1,
    r1is: circuitInputs.r1is,
    r2is: circuitInputs.r2is,
  })
  const { witness: ct1Witness } = await execute(userDataEncryptionCt1Circuit, {
    pk1is: circuitInputs.pk1is,
    ct1is: circuitInputs.ct1is,
    u: circuitInputs.u,
    e1: circuitInputs.e1,
    p1is: circuitInputs.p1is,
    p2is: circuitInputs.p2is,
  })

  // --- The WEFT constraint: gradients inside the clamp ---
  report('bounds')
  const { witness: weftWitness, returnValue: weftReturn } = await execute(weftCircuit, {
    ct0is: circuitInputs.ct0is,
    ct1is: circuitInputs.ct1is,
    k1: circuitInputs.k1,
    gradients: { coefficients: witness.gradients.map(signedToField) },
    quotients: { coefficients: witness.quotients.map(signedToField) },
    max_grad_int: maxGradInt,
    quotient_bound: quotientBound,
  })

  const ct0Backend = new UltraHonkBackend((userDataEncryptionCt0Circuit as CompiledCircuit).bytecode, api)
  const ct1Backend = new UltraHonkBackend((userDataEncryptionCt1Circuit as CompiledCircuit).bytecode, api)
  const encryptionBackend = new UltraHonkBackend((userDataEncryptionCircuit as CompiledCircuit).bytecode, api)
  const weftBackend = new UltraHonkBackend((weftCircuit as CompiledCircuit).bytecode, api)
  const foldBackend = new UltraHonkBackend((foldCircuit as CompiledCircuit).bytecode, api)

  const recursive = { verifierTarget: 'noir-recursive-no-zk' } as const

  const { proof: ct0Proof, publicInputs: ct0PublicInputs } = await ct0Backend.generateProof(ct0Witness, recursive)
  const { proof: ct1Proof, publicInputs: ct1PublicInputs } = await ct1Backend.generateProof(ct1Witness, recursive)
  const { proof: weftProof, publicInputs: weftPublicInputs } = await weftBackend.generateProof(weftWitness, recursive)

  const ct0Artifacts = await ct0Backend.generateRecursiveProofArtifacts(ct0Proof, ct0PublicInputs.length, recursive)
  const ct1Artifacts = await ct1Backend.generateRecursiveProofArtifacts(ct1Proof, ct1PublicInputs.length, recursive)
  const weftArtifacts = await weftBackend.generateRecursiveProofArtifacts(weftProof, weftPublicInputs.length, recursive)

  // --- Roll the two halves into a single encryption proof ---
  report('binding')
  const { witness: encryptionWitness } = await execute(userDataEncryptionCircuit, {
    ct0_verification_key: ct0Artifacts.vkAsFields,
    ct0_proof: proofToFields(ct0Proof),
    ct0_public_inputs: ct0PublicInputs,
    ct0_key_hash: ct0Artifacts.vkHash,
    ct1_verification_key: ct1Artifacts.vkAsFields,
    ct1_proof: proofToFields(ct1Proof),
    ct1_public_inputs: ct1PublicInputs,
    ct1_key_hash: ct1Artifacts.vkHash,
  })

  const { proof: encryptionProof, publicInputs: encryptionPublicInputs } = await encryptionBackend.generateProof(
    encryptionWitness,
    recursive,
  )
  const encryptionArtifacts = await encryptionBackend.generateRecursiveProofArtifacts(
    encryptionProof,
    encryptionPublicInputs.length,
    recursive,
  )

  // --- Bind encryption to bounds, and emit the proof the contract verifies ---
  report('folding')
  const { witness: foldWitness } = await execute(foldCircuit, {
    user_data_encryption_verification_key: encryptionArtifacts.vkAsFields,
    user_data_encryption_proof: proofToFields(encryptionProof),
    user_data_encryption_public_inputs: encryptionPublicInputs,
    user_data_encryption_key_hash: encryptionArtifacts.vkHash,
    weft_verification_key: weftArtifacts.vkAsFields,
    weft_proof: proofToFields(weftProof),
    weft_key_hash: weftArtifacts.vkHash,
    max_grad_int: maxGradInt,
    quotient_bound: quotientBound,
    ct_commitment: String((weftReturn as string[])[0]),
    k1_commitment: String((weftReturn as string[])[1]),
  })

  return foldBackend.generateProof(foldWitness, { verifierTarget: 'evm' })
}
