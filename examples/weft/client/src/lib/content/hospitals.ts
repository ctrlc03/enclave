// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * The three participants in the demo round, ported from the original WEFT demo
 * (github.com/auryn-macmillan/weft).
 *
 * Each maps to one of anvil's deterministic accounts (6, 7 and 8) so a visitor can act
 * as any hospital by switching accounts in their wallet. Accounts 1-5 are the
 * ciphernodes and 0 pays for rounds — keeping the roles on distinct accounts means
 * the UI can tell who is who, and mirrors a real deployment where they are separate
 * organisations. The patient counts are narrative
 * only — WEFT v1 weights every client equally (a plain mean), so a larger hospital
 * does not currently carry more weight in the aggregate.
 */
export interface Hospital {
  id: string
  name: string
  patientCount: number
  specialty: string
  /** Anvil account this hospital submits from. */
  address: `0x${string}`
  /** Seed for the synthetic gradient vector, so runs are reproducible. */
  seed: number
}

export const HOSPITALS: Hospital[] = [
  {
    id: 'st-mercy',
    name: 'St. Mercy General',
    patientCount: 12400,
    specialty: 'Endocrinology & Diabetes',
    address: '0x976EA74026E726554dB657fA54763abd0C3a0aa9',
    seed: 1,
  },
  {
    id: 'eastside',
    name: 'Eastside Medical',
    patientCount: 8200,
    specialty: 'Community Health',
    address: '0x14dC79964da2C08b23698B3D3cc7Ca32193d9955',
    seed: 2,
  },
  {
    id: 'pacific',
    name: 'Pacific University',
    patientCount: 22000,
    specialty: 'Medical Research',
    address: '0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f',
    seed: 3,
  },
]

export function hospitalForAddress(address?: string): Hospital | undefined {
  if (!address) return undefined
  return HOSPITALS.find((hospital) => hospital.address.toLowerCase() === address.toLowerCase())
}

/**
 * Deterministic stand-in for a local training run.
 *
 * A real client would compute these by backpropagating over its own patient records;
 * only the gradient vector ever leaves the hospital, and here it leaves encrypted.
 */
export function syntheticGradients(seed: number, size: number): Float32Array {
  const gradients = new Float32Array(size)
  for (let index = 0; index < size; index++) {
    gradients[index] = Math.sin(seed * 7.13 + index * 1.37) * 0.5
  }
  return gradients
}
