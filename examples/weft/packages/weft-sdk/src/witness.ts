// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * Witnesses for the `weft` gradient-bounds circuit.
 *
 * `encryptVectorAndGenInputs` returns everything `user_data_encryption` needs, including
 * the plaintext polynomial `k1`. The bounds circuit additionally needs the quantized
 * gradients themselves and the quotients of the reduction modulo `t` — neither is part
 * of the encryption inputs, so they are re-derived here from `k1`.
 *
 * See `circuits/lib/src/gradient_bounds.nr` for why the gradients cannot simply be read
 * off `k1`: the input generator computes `k1 = center_t([q * m]_t)`, and multiplication
 * by `q mod t` scrambles ordering.
 */

/** Preset values needed to invert `k1` back to gradients. */
export interface PlaintextParams {
  /** Plaintext modulus `t`. */
  plaintextModulus: bigint
  /** `q mod t`, centered into `(-t/2, t/2]`. */
  qModTCentered: bigint
}

export interface GradientWitness {
  /** Quantized gradients, centered — the circuit's `gradients` input. */
  gradients: bigint[]
  /** Quotients of the modular reduction — the circuit's `quotients` input. */
  quotients: bigint[]
  /** `ceil((|q mod t| * maxGradInt + t/2) / t)`; a public input. */
  quotientBound: bigint
}

/**
 * BN254 scalar field order.
 *
 * Circuit inputs arrive as field elements, so a centered value like `-7` is carried as
 * `p - 7`. Unwrapping that is the first step of reading anything back out of `k1`.
 */
export const BN254_FIELD_ORDER = 21888242871839275222246405745257275088548364400416034343698204186575808495617n

/** Interpret a BN254 field element as the signed integer it represents. */
export function fieldToSigned(value: bigint): bigint {
  return value > BN254_FIELD_ORDER / 2n ? value - BN254_FIELD_ORDER : value
}

/**
 * Render a signed integer as a BN254 field element string.
 *
 * Noir's ABI encoder rejects a literal `-1`; negatives must be given as `p - 1`.
 */
export function signedToField(value: bigint): string {
  return (value < 0n ? value + BN254_FIELD_ORDER : value).toString()
}

/** Centre `value` into `(-modulus/2, modulus/2]`. */
export function center(value: bigint, modulus: bigint): bigint {
  const reduced = ((value % modulus) + modulus) % modulus
  return reduced > modulus / 2n ? reduced - modulus : reduced
}

/** Modular inverse via the extended Euclidean algorithm. */
export function modInverse(value: bigint, modulus: bigint): bigint {
  let [old_r, r] = [((value % modulus) + modulus) % modulus, modulus]
  let [old_s, s] = [1n, 0n]

  while (r !== 0n) {
    const quotient = old_r / r
    ;[old_r, r] = [r, old_r - quotient * r]
    ;[old_s, s] = [s, old_s - quotient * s]
  }

  if (old_r !== 1n) {
    throw new Error(`${value} is not invertible modulo ${modulus} — the preset is unusable for WEFT`)
  }

  return ((old_s % modulus) + modulus) % modulus
}

/** The quotient bound the circuit range-checks against. */
export function quotientBoundFor(maxGradInt: number, params: PlaintextParams): bigint {
  const magnitude = params.qModTCentered < 0n ? -params.qModTCentered : params.qModTCentered
  const numerator = magnitude * BigInt(maxGradInt) + params.plaintextModulus / 2n
  // Round up, then leave a slot of slack so an exactly-on-the-boundary quotient still
  // satisfies the range check.
  return (numerator + params.plaintextModulus - 1n) / params.plaintextModulus + 1n
}

/**
 * Recover the gradient and quotient witnesses from the plaintext polynomial.
 *
 * Inverts `k1 = center_t([q * m]_t)` coefficient-wise, then derives the quotient that
 * makes the circuit's relation `q_mod_t * m - k1 = t * quotient` hold exactly over the
 * integers.
 *
 * @param k1 The plaintext polynomial from `encryptVectorAndGenInputs`, as decimal strings.
 * @param maxGradInt The round's clamp, `round(G * S)`.
 */
export function deriveGradientWitness(k1: readonly (string | bigint)[], maxGradInt: number, params: PlaintextParams): GradientWitness {
  const t = params.plaintextModulus
  const qInverse = modInverse(params.qModTCentered, t)

  const gradients: bigint[] = []
  const quotients: bigint[] = []

  for (const raw of k1) {
    const coefficient = center(fieldToSigned(BigInt(raw)), t)

    // m = q^-1 * k1 (mod t), centered. Unique because |m| <= maxGradInt < t/2.
    const gradient = center(qInverse * coefficient, t)

    if (gradient > BigInt(maxGradInt) || gradient < -BigInt(maxGradInt)) {
      throw new Error(`gradient ${gradient} exceeds the round clamp of ${maxGradInt}; the circuit would reject this ciphertext`)
    }

    // Exact over the integers, so the circuit's assertion holds without reduction.
    const numerator = params.qModTCentered * gradient - coefficient
    if (numerator % t !== 0n) {
      throw new Error('k1 is not congruent to q*m mod t — preset mismatch between client and circuit')
    }

    gradients.push(gradient)
    quotients.push(numerator / t)
  }

  return { gradients, quotients, quotientBound: quotientBoundFor(maxGradInt, params) }
}
