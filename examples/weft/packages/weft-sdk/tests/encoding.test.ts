// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { describe, expect, it } from 'vitest'

import {
  OverflowInvariantError,
  decodeAggregate,
  decodeAggregates,
  decodeCoefficient,
  decodePlaintextVector,
  encodeCoefficient,
  encodeGradient,
  encodeGradients,
  maxScaleFactor,
  quantizeBound,
  validateOverflowInvariant,
} from '../src/encoding'
import { ParamSet, PRESETS } from '../src/params'

const SECURE_T = PRESETS[ParamSet.SecureThreshold8192].plaintextModulus // 1_000_000n
const INSECURE_T = PRESETS[ParamSet.InsecureThreshold512].plaintextModulus // 100n

describe('coefficient encoding', () => {
  it('round-trips positive and negative values', () => {
    for (const value of [-4096, -1, 0, 1, 4096]) {
      expect(decodeCoefficient(encodeCoefficient(value, SECURE_T), SECURE_T)).toBe(BigInt(value))
    }
  })

  it('stores negatives as t - |x|', () => {
    expect(encodeCoefficient(-1, SECURE_T)).toBe(SECURE_T - 1n)
    expect(encodeCoefficient(-4096, SECURE_T)).toBe(SECURE_T - 4096n)
  })

  it('treats exactly t/2 as positive', () => {
    // The boundary matters: decode uses `> t/2`, so t/2 itself decodes unchanged.
    expect(decodeCoefficient(SECURE_T / 2n, SECURE_T)).toBe(SECURE_T / 2n)
    expect(decodeCoefficient(SECURE_T / 2n + 1n, SECURE_T)).toBe(SECURE_T / 2n + 1n - SECURE_T)
  })
})

describe('gradient quantization', () => {
  it('clamps to [-1, 1] before scaling', () => {
    expect(encodeGradient(5, 1024, SECURE_T)).toBe(1024n)
    expect(decodeCoefficient(encodeGradient(-5, 1024, SECURE_T), SECURE_T)).toBe(-1024n)
  })

  it('round-trips within one quantization step', () => {
    const scale = 1024
    for (const gradient of [0.5, -0.25, 0.125, -0.0625, 0]) {
      const decoded = decodeAggregate(encodeGradient(gradient, scale, SECURE_T), 1, scale, SECURE_T)
      expect(Math.abs(decoded - gradient)).toBeLessThanOrEqual(1 / scale)
    }
  })

  it('zero-pads the vector to the ring degree', () => {
    const encoded = encodeGradients([0.5, -0.5], 8, 1024, SECURE_T)
    expect(encoded.length).toBe(8)
    expect(encoded[0]).toBe(512n)
    expect(encoded[1]).toBe(SECURE_T - 512n)
    expect(encoded.slice(2)).toEqual(new BigUint64Array(6))
  })

  it('rejects models larger than one ciphertext', () => {
    expect(() => encodeGradients(new Array(9).fill(0), 8, 1024, SECURE_T)).toThrow(/single-ciphertext/)
  })
})

describe('aggregation', () => {
  it('decodes a homomorphic sum to the mean', () => {
    const scale = 1024
    const gradients = [0.5, -0.25, 0.125]

    const sum = gradients.reduce((acc, g) => (acc + encodeGradient(g, scale, SECURE_T)) % SECURE_T, 0n)
    const mean = decodeAggregate(sum, gradients.length, scale, SECURE_T)

    const expected = gradients.reduce((a, b) => a + b, 0) / gradients.length
    expect(Math.abs(mean - expected)).toBeLessThanOrEqual(1 / scale)
  })

  it('handles an aggregate that sums to a negative value', () => {
    const scale = 1024
    const gradients = [-0.5, -0.25]

    const sum = gradients.reduce((acc, g) => (acc + encodeGradient(g, scale, SECURE_T)) % SECURE_T, 0n)
    expect(decodeAggregate(sum, gradients.length, scale, SECURE_T)).toBeCloseTo(-0.375, 3)
  })

  it('truncates padding slots to the model size', () => {
    const coefficients = [1024n, SECURE_T - 1024n, 0n, 0n]
    const gradients = decodeAggregates(coefficients, 2, 1, 1024, SECURE_T)

    expect(Array.from(gradients)).toEqual([1, -1])
  })

  it('rejects an output shorter than the model', () => {
    expect(() => decodeAggregates([1n], 4, 1, 1024, SECURE_T)).toThrow(/expected at least 4/)
  })
})

describe('overflow invariant', () => {
  it('accepts rounds that fit inside (-t/2, t/2)', () => {
    expect(() => validateOverflowInvariant(SECURE_T, 10, 4096)).not.toThrow()
  })

  it('rejects rounds that would wrap', () => {
    expect(() => validateOverflowInvariant(SECURE_T, 200, 4096)).toThrow(OverflowInvariantError)
    // The insecure dev preset leaves almost no headroom: t/2 is only 50.
    expect(() => validateOverflowInvariant(INSECURE_T, 3, 32)).toThrow(OverflowInvariantError)
    expect(() => validateOverflowInvariant(INSECURE_T, 3, 16)).not.toThrow()
  })

  it('picks the largest safe power-of-two scale factor', () => {
    for (const [t, n] of [
      [SECURE_T, 10],
      [SECURE_T, 3],
      [INSECURE_T, 3],
    ] as const) {
      const scale = maxScaleFactor(t, n)!
      expect(scale).toBeGreaterThan(0)
      expect(Math.log2(scale) % 1).toBe(0)
      expect(() => validateOverflowInvariant(t, n, quantizeBound(scale))).not.toThrow()
      expect(() => validateOverflowInvariant(t, n, quantizeBound(scale * 2))).toThrow(OverflowInvariantError)
    }
  })

  it('returns null when no scale factor works', () => {
    expect(maxScaleFactor(INSECURE_T, 60)).toBeNull()
    expect(maxScaleFactor(SECURE_T, 0)).toBeNull()
  })
})

describe('decodePlaintextVector', () => {
  it('decodes little-endian u64s', () => {
    // encode_vec_u64_to_bytes([1, 256]) in e3-bfv-client
    const hex = '0x01000000000000000001000000000000'
    expect(decodePlaintextVector(hex)).toEqual([1n, 256n])
  })

  it('rejects a truncated payload', () => {
    expect(() => decodePlaintextVector('0x0100')).toThrow(/multiple of 8/)
  })
})
