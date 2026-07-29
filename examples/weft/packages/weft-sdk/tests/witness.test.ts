// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * Checks the witness derivation against real BFV encryption output.
 *
 * A unit test over synthetic `k1` would only prove the algebra is self-consistent. The
 * value here is asserting the circuit's exact relation holds for a `k1` produced by the
 * Rust input generator, since a mismatch in centering, field representation or the
 * preset's `q mod t` would make every proof fail at witness generation.
 */

import { encryptVectorAndGenInputs, generatePublicKey, getThresholdBfvParamsSet } from '@interfold/sdk'
import { describe, expect, it } from 'vitest'

import { encodeGradients } from '../src/encoding'
import { deriveGradientWitness, fieldToSigned, quotientBoundFor } from '../src/witness'

const PRESET = 'INSECURE_THRESHOLD_512'
/** `center_t(q mod t)` for the insecure preset; mirrors `Q_MOD_T_CENTERED` in Noir. */
const Q_MOD_T_CENTERED = -7n
const SCALE_FACTOR = 16

async function encryptFixture(gradients: number[]) {
  const params = await getThresholdBfvParamsSet(PRESET)
  const encoded = encodeGradients(gradients, params.degree, SCALE_FACTOR, params.plaintextModulus)
  const publicKey = await generatePublicKey(PRESET)
  const { circuitInputs } = await encryptVectorAndGenInputs(encoded, publicKey, PRESET)

  const k1 = (circuitInputs as unknown as { k1: { coefficients: string[] } }).k1

  return { t: params.plaintextModulus, k1: k1.coefficients }
}

describe('gradient witness', () => {
  it('recovers the quantized gradients from a real ciphertext', async () => {
    const { t, k1 } = await encryptFixture([1.0, -1.0, 0.5, -0.5, 0.0625, -0.0625])
    const witness = deriveGradientWitness(k1, SCALE_FACTOR, {
      plaintextModulus: t,
      qModTCentered: Q_MOD_T_CENTERED,
    })

    // ±1.0, ±0.5, ±0.0625 at S = 16. The input generator reverses the coefficients, so
    // compare as a set rather than in order.
    const nonZero = witness.gradients.filter((g) => g !== 0n).sort((a, b) => Number(a - b))
    expect(nonZero).toEqual([-16n, -8n, -1n, 1n, 8n, 16n])
  }, 60_000)

  it('satisfies the circuit relation for every coefficient', async () => {
    const { t, k1 } = await encryptFixture([1.0, -0.75, 0.25, -0.0625])
    const witness = deriveGradientWitness(k1, SCALE_FACTOR, {
      plaintextModulus: t,
      qModTCentered: Q_MOD_T_CENTERED,
    })

    // This is exactly what check_gradient_bounds asserts in Noir.
    for (let index = 0; index < k1.length; index++) {
      const lhs = Q_MOD_T_CENTERED * witness.gradients[index] - fieldToSigned(BigInt(k1[index]))
      expect(lhs).toBe(t * witness.quotients[index])
    }

    // And the quotients stay inside the bound the circuit range-checks.
    for (const quotient of witness.quotients) {
      expect(quotient <= witness.quotientBound).toBe(true)
      expect(quotient >= -witness.quotientBound).toBe(true)
    }
  }, 60_000)

  it('refuses to build a witness for a gradient past the clamp', async () => {
    // Encoded at S = 16 but declared with a clamp of 4: the ±16 coefficients are now
    // out of range, which is precisely what the circuit would reject.
    const { t, k1 } = await encryptFixture([1.0, -1.0])

    expect(() => deriveGradientWitness(k1, 4, { plaintextModulus: t, qModTCentered: Q_MOD_T_CENTERED })).toThrow(/exceeds the round clamp/)
  }, 60_000)

  it('derives the quotient bound from the clamp', () => {
    // ceil((7 * 16 + 50) / 100) + 1 = 3
    expect(quotientBoundFor(16, { plaintextModulus: 100n, qModTCentered: -7n })).toBe(3n)
  })
})
