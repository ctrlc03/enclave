// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * The real proof, against the real verifier.
 *
 * Every other test in this suite stubs the verifier, because proving takes ~90s. This
 * one uses a committed fixture produced by the actual SDK pipeline and the generated
 * Solidity verifier, so it is the only place that would catch a public-input encoding
 * mismatch between the two — the failure mode that looks fine in isolation on both
 * sides and rejects every submission in production.
 *
 * Regenerate `fixtures/bounds-proof.json` after any circuit change; a stale fixture
 * fails here rather than silently passing.
 */

import { expect } from 'chai'

import fixture from './fixtures/bounds-proof.json'
import type { FLAggregator, HonkVerifier, MockInterfold } from '../types'
import { PARAM_SET_INSECURE_512, deployFLAggregator, deployRealBoundsVerifier, encodeCustomParams, encodeInput, ethers } from './utils'

/** The committee key the fixture was proved under. */
const PK_COMMITMENT = fixture.publicInputs[2]

describe('input-validity proof (real verifier)', function () {
  // Deploying and running the generated verifier is heavy.
  this.timeout(120_000)

  let aggregator: FLAggregator
  let mockInterfold: MockInterfold
  let boundsVerifier: HonkVerifier

  const roundConfig = () => ({
    numClients: 3,
    modelSize: 128,
    scaleFactor: fixture.scaleFactor,
    paramSet: PARAM_SET_INSECURE_512,
  })

  before(async () => {
    boundsVerifier = await deployRealBoundsVerifier()
  })

  beforeEach(async () => {
    ;({ aggregator, mockInterfold } = await deployFLAggregator({ boundsVerifier: boundsVerifier as never }))
    await mockInterfold.setCommitteePublicKey(PK_COMMITMENT)
  })

  const openRound = async (overrides: Partial<ReturnType<typeof roundConfig>> = {}) => {
    const e3Id = await mockInterfold.nextE3Id()
    await mockInterfold.request(await aggregator.getAddress(), encodeCustomParams({ ...roundConfig(), ...overrides }))
    return e3Id
  }

  it('verifies the fixture proof directly', async () => {
    expect(await boundsVerifier.verify.staticCall(fixture.proof, fixture.publicInputs)).to.equal(true)
  })

  it('accepts a submission carrying a valid proof', async () => {
    const e3Id = await openRound()

    await expect(aggregator.publishInput(e3Id, encodeInput(fixture.proof, fixture.ciphertext)))
      .to.emit(aggregator, 'InputPublished')
      .withArgs(e3Id, fixture.ciphertext, 0n)

    expect(await aggregator.inputCounts(e3Id)).to.equal(1n)
  })

  it('rejects a proof made for a looser clamp than the round allows', async () => {
    // The proof is sound, but for max_grad_int = 16. The contract supplies the round's
    // own scale factor as the public input, so it cannot be reused at a different clamp
    // — which is the whole reason the contract, not the submitter, provides it.
    const e3Id = await openRound({ scaleFactor: 8 })

    await expect(aggregator.publishInput(e3Id, encodeInput(fixture.proof, fixture.ciphertext))).to.be.revertedWithCustomError(
      aggregator,
      'InvalidBoundsProof',
    )
  })

  it('rejects a proof made under a different committee key', async () => {
    // Same reasoning for the pk commitment: a ciphertext encrypted to another committee
    // must not be replayable into this round.
    const e3Id = await openRound()
    await mockInterfold.setCommitteePublicKey(ethers.zeroPadValue('0xdeadbeef', 32))

    await expect(aggregator.publishInput(e3Id, encodeInput(fixture.proof, fixture.ciphertext))).to.be.revertedWithCustomError(
      aggregator,
      'InvalidBoundsProof',
    )
  })

  it('rejects a tampered proof', async () => {
    const e3Id = await openRound()
    const tampered = `0x${'00'.repeat(32)}${fixture.proof.slice(66)}`

    await expect(aggregator.publishInput(e3Id, encodeInput(tampered, fixture.ciphertext))).to.be.revertedWithCustomError(
      aggregator,
      'InvalidBoundsProof',
    )
  })
})
