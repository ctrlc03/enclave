// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * Fixed-point gradient encoding — the TypeScript mirror of
 * `examples/weft/program/src/encoding.rs`. Both sides must agree exactly; the parity
 * test in `tests/parity.test.ts` pins them to the same vectors.
 *
 * Gradients are clamped to `[-G, G]`, quantized with a fixed-point scale `S`, and
 * negatives are stored in two's complement modulo `t`. After the committee decrypts
 * the homomorphic sum, values above `t/2` unwrap to negatives and the FedAvg `1/n`
 * scalar is applied in plaintext — BFV has no fractional plaintext inverse.
 */

/** Absolute gradient clamp applied before quantization. */
export const MAX_GRAD_ABS = 1.0

export class OverflowInvariantError extends Error {
  constructor(
    readonly plaintextModulus: bigint,
    readonly numClients: number,
    readonly maxGradInt: number,
  ) {
    super(
      `overflow invariant violated: numClients (${numClients}) * maxGradInt (${maxGradInt}) = ` +
        `${BigInt(numClients) * BigInt(maxGradInt)} >= t/2 (${plaintextModulus / 2n})`,
    )
    this.name = 'OverflowInvariantError'
  }
}

/** `max_grad_int` for a given scale: the quantization of `MAX_GRAD_ABS`. */
export function quantizeBound(scaleFactor: number): number {
  return Math.round(MAX_GRAD_ABS * scaleFactor)
}

/**
 * `n * S * G < t / 2`. Violating it makes the aggregate wrap modulo `t`, and the
 * two's-complement decode then returns a confidently wrong sign.
 */
export function validateOverflowInvariant(plaintextModulus: bigint, numClients: number, maxGradInt: number): void {
  if (BigInt(numClients) * BigInt(maxGradInt) >= plaintextModulus / 2n) {
    throw new OverflowInvariantError(plaintextModulus, numClients, maxGradInt)
  }
}

/**
 * Largest power-of-two scale factor that keeps `numClients` contributions inside
 * `(-t/2, t/2)`. Returns `null` when even `S = 1` overflows — the round has too many
 * clients for the preset and must be split.
 */
export function maxScaleFactor(plaintextModulus: bigint, numClients: number): number | null {
  if (numClients <= 0) return null

  const budget = (plaintextModulus / 2n - 1n) / BigInt(numClients)
  const scale = Math.floor(Number(budget) / MAX_GRAD_ABS)
  if (scale < 1) return null

  const powerOfTwo = 2 ** Math.floor(Math.log2(scale))
  validateOverflowInvariant(plaintextModulus, numClients, quantizeBound(powerOfTwo))

  return powerOfTwo
}

/** Two's complement modulo `t`: `x >= 0 -> x`, `-x -> t - x`. */
export function encodeCoefficient(value: number, plaintextModulus: bigint): bigint {
  const magnitude = BigInt(Math.abs(value)) % plaintextModulus
  return value >= 0 ? magnitude : plaintextModulus - magnitude
}

/** Inverse of {@link encodeCoefficient}: values above `t/2` are negative. */
export function decodeCoefficient(coefficient: bigint, plaintextModulus: bigint): bigint {
  return coefficient > plaintextModulus / 2n ? coefficient - plaintextModulus : coefficient
}

/** Clamp, quantize and two's-complement-encode a single gradient. */
export function encodeGradient(gradient: number, scaleFactor: number, plaintextModulus: bigint): bigint {
  const clamped = Math.min(Math.max(gradient, -MAX_GRAD_ABS), MAX_GRAD_ABS)
  return encodeCoefficient(Math.round(clamped * scaleFactor), plaintextModulus)
}

/**
 * Encode a whole gradient vector, zero-padding to `slots`.
 *
 * WEFT v1 is single-ciphertext: the model must fit in one ring, so `gradients.length`
 * may not exceed the preset's degree.
 */
export function encodeGradients(
  gradients: ArrayLike<number>,
  slots: number,
  scaleFactor: number,
  plaintextModulus: bigint,
): BigUint64Array {
  if (gradients.length > slots) {
    throw new Error(
      `model has ${gradients.length} parameters but the active preset only provides ${slots} slots; ` + 'WEFT v1 is single-ciphertext',
    )
  }

  const encoded = new BigUint64Array(slots)
  for (let index = 0; index < gradients.length; index++) {
    encoded[index] = encodeGradient(gradients[index], scaleFactor, plaintextModulus)
  }
  return encoded
}

/** Decode one aggregated coefficient to a float, applying the FedAvg `1/n` scalar. */
export function decodeAggregate(coefficient: bigint, numClients: number, scaleFactor: number, plaintextModulus: bigint): number {
  const signed = decodeCoefficient(coefficient, plaintextModulus)
  return Number(signed) / (numClients * scaleFactor)
}

/** Decode a whole decrypted vector to averaged gradients. */
export function decodeAggregates(
  coefficients: ArrayLike<bigint>,
  modelSize: number,
  numClients: number,
  scaleFactor: number,
  plaintextModulus: bigint,
): Float32Array {
  if (numClients <= 0) throw new Error('numClients must be greater than zero')
  if (scaleFactor <= 0) throw new Error('scaleFactor must be greater than zero')
  if (coefficients.length < modelSize) {
    throw new Error(`plaintext output holds ${coefficients.length} values, expected at least ${modelSize}`)
  }

  const gradients = new Float32Array(modelSize)
  for (let index = 0; index < modelSize; index++) {
    gradients[index] = decodeAggregate(coefficients[index], numClients, scaleFactor, plaintextModulus)
  }
  return gradients
}

/**
 * Decode Interfold's `plaintextOutput` into coefficients.
 *
 * The committee publishes the decrypted vector as little-endian `u64`s
 * (`e3_bfv_client::encode_vec_u64_to_bytes`). The SDK's `decodePlaintextOutput` only
 * returns the first value, which is not enough for a gradient vector.
 */
export function decodePlaintextVector(plaintextOutput: string | Uint8Array): bigint[] {
  const bytes =
    typeof plaintextOutput === 'string'
      ? Uint8Array.from(
          (plaintextOutput.startsWith('0x') ? plaintextOutput.slice(2) : plaintextOutput)
            .match(/.{1,2}/g)
            ?.map((byte) => parseInt(byte, 16)) ?? [],
        )
      : plaintextOutput

  if (bytes.length % 8 !== 0) {
    throw new Error(`plaintext output length ${bytes.length} is not a multiple of 8`)
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const values: bigint[] = new Array(bytes.length / 8)
  for (let index = 0; index < values.length; index++) {
    values[index] = view.getBigUint64(index * 8, true)
  }
  return values
}
