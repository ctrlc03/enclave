// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * Pins the TypeScript encoder to the same vectors as the Rust one.
 *
 * A silent divergence between the two is the failure mode that would corrupt a round
 * without any error surfacing — clients would encrypt under one convention and the
 * coordinator would decode under another. The Rust half of this test lives in
 * `program/src/encoding.rs::tests::matches_shared_fixtures`.
 */

import { describe, expect, it } from 'vitest'

import fixtures from './fixtures/encoding-vectors.json' with { type: 'json' }
import { encodeGradient, maxScaleFactor } from '../src/encoding'

describe('cross-language encoding parity', () => {
  const plaintextModulus = BigInt(fixtures.plaintextModulus)

  it.each(fixtures.cases)('encodes $gradient to $encoded', ({ gradient, encoded }) => {
    expect(encodeGradient(gradient, fixtures.scaleFactor, plaintextModulus)).toBe(BigInt(encoded))
  })

  it.each(fixtures.scaleFactors)('picks scale factor $maxScaleFactor for t=$plaintextModulus, n=$numClients', (fixture) => {
    expect(maxScaleFactor(BigInt(fixture.plaintextModulus), fixture.numClients)).toBe(fixture.maxScaleFactor)
  })
})
