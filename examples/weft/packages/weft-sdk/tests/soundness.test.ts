// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * Does the bounds proof actually bind?
 *
 * `deriveGradientWitness` refuses to build a witness for an out-of-clamp gradient, but
 * that is a client-side courtesy — an attacker simply would not call it. What matters is
 * whether the *circuit* rejects, so these tests derive the witnesses by hand, exactly as
 * a malicious client would, and check that constraint satisfaction fails.
 *
 * The Noir unit tests in `circuits/lib/src/gradient_bounds.nr` cover the same ground with
 * hand-written values; these run the real encryption pipeline into the compiled circuit,
 * so a mismatch between what the SDK produces and what the circuit constrains shows up
 * here rather than in production.
 */

import { encryptVectorAndGenInputs, generatePublicKey, getThresholdBfvParamsSet } from '@interfold/sdk'
import { Noir, type CompiledCircuit } from '@noir-lang/noir_js'
import { describe, expect, it } from 'vitest'

import weftCircuit from '../../../circuits/bin/weft/target/weft.json'
import { encodeGradients } from '../src/encoding'
import { center, fieldToSigned, modInverse, quotientBoundFor, signedToField } from '../src/witness'

const PRESET = 'INSECURE_THRESHOLD_512'
const Q_MOD_T_CENTERED = -7n
const ROUND_CLAMP = 16

/** Witness derivation with the range guard removed — what an attacker would run. */
function deriveUnchecked(k1: string[], t: bigint) {
  const qInverse = modInverse(Q_MOD_T_CENTERED, t)
  const gradients: bigint[] = []
  const quotients: bigint[] = []

  for (const raw of k1) {
    const coefficient = center(fieldToSigned(BigInt(raw)), t)
    const gradient = center(qInverse * coefficient, t)
    gradients.push(gradient)
    quotients.push((Q_MOD_T_CENTERED * gradient - coefficient) / t)
  }

  return { gradients, quotients }
}

async function encryptAt(scaleFactor: number, values: number[]) {
  const params = await getThresholdBfvParamsSet(PRESET)
  const encoded = encodeGradients(values, params.degree, scaleFactor, params.plaintextModulus)
  const publicKey = await generatePublicKey(PRESET)
  const { circuitInputs } = await encryptVectorAndGenInputs(encoded, publicKey, PRESET)

  return { t: params.plaintextModulus, inputs: circuitInputs as unknown as Record<string, unknown> }
}

function execute(inputs: Record<string, unknown>, gradients: bigint[], quotients: bigint[], t: bigint, clamp: number) {
  return new Noir(weftCircuit as unknown as CompiledCircuit).execute({
    ct0is: inputs.ct0is,
    ct1is: inputs.ct1is,
    k1: inputs.k1,
    gradients: { coefficients: gradients.map(signedToField) },
    quotients: { coefficients: quotients.map(signedToField) },
    max_grad_int: String(clamp),
    quotient_bound: quotientBoundFor(clamp, { plaintextModulus: t, qModTCentered: Q_MOD_T_CENTERED }).toString(),
  } as never)
}

describe('bounds proof soundness', () => {
  it('accepts an honestly encoded gradient vector', async () => {
    const { t, inputs } = await encryptAt(ROUND_CLAMP, [1.0, -0.75, 0.25])
    const k1 = (inputs.k1 as { coefficients: string[] }).coefficients
    const { gradients, quotients } = deriveUnchecked(k1, t)

    await expect(execute(inputs, gradients, quotients, t, ROUND_CLAMP)).resolves.toBeDefined()
  }, 60_000)

  it('rejects gradients encoded past the round clamp', async () => {
    // The poisoning attack: encode at S = 64 while the round declares S = 16, so every
    // gradient carries four times the influence it is entitled to. The encryption is
    // perfectly honest — only the magnitude is wrong, which is precisely what no
    // on-chain check could see.
    const { t, inputs } = await encryptAt(64, [1.0, -1.0, 0.5])
    const k1 = (inputs.k1 as { coefficients: string[] }).coefficients
    const { gradients, quotients } = deriveUnchecked(k1, t)

    const largest = gradients.reduce((max, g) => ((g < 0n ? -g : g) > max ? (g < 0n ? -g : g) : max), 0n)
    expect(largest).toBeGreaterThan(BigInt(ROUND_CLAMP))

    await expect(execute(inputs, gradients, quotients, t, ROUND_CLAMP)).rejects.toThrow()
  }, 60_000)

  it('rejects a witness that misreports the plaintext', async () => {
    // Claim every gradient is zero while the ciphertext encodes something else. This is
    // the attack the modular relation exists to stop: without it a prover could satisfy
    // the clamp with values unrelated to what was encrypted.
    const { t, inputs } = await encryptAt(ROUND_CLAMP, [1.0, -0.75, 0.25])
    const k1 = (inputs.k1 as { coefficients: string[] }).coefficients
    const zeros = new Array<bigint>(k1.length).fill(0n)

    await expect(execute(inputs, zeros, zeros, t, ROUND_CLAMP)).rejects.toThrow()
  }, 60_000)
})
