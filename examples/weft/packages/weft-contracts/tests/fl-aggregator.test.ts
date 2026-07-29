// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { expect } from 'chai'
import type { FLAggregator, MockBoundsVerifier, MockInterfold } from '../types'
import { PARAM_SET_INSECURE_512, PARAM_SET_SECURE_8192, deployFLAggregator, encodeCustomParams, encodeInput, ethers } from './utils'

const CIPHERTEXT = '0xdeadbeef'
const PROOF = '0xc0ffee'
/** What `publishInput` takes: an ABI-encoded (proof, ciphertext) pair. */
const INPUT = encodeInput(PROOF, CIPHERTEXT)

describe('FLAggregator', () => {
  let aggregator: FLAggregator
  let mockInterfold: MockInterfold
  let boundsVerifier: MockBoundsVerifier

  const defaultConfig = () => ({
    numClients: 3,
    modelSize: 128,
    scaleFactor: 16, // 3 * 16 = 48 < 50 = t/2 for the insecure preset
    paramSet: PARAM_SET_INSECURE_512,
  })

  const requestRound = async (overrides: Partial<ReturnType<typeof defaultConfig>> = {}) => {
    const e3Id = await mockInterfold.nextE3Id()
    await mockInterfold.request(await aggregator.getAddress(), encodeCustomParams({ ...defaultConfig(), ...overrides }))
    return e3Id
  }

  beforeEach(async () => {
    ;({ aggregator, mockInterfold, boundsVerifier } = await deployFLAggregator())
  })

  describe('presetParameters', () => {
    it('mirrors the Rust preset constants', async () => {
      expect(await aggregator.presetParameters(PARAM_SET_INSECURE_512)).to.deep.equal([100n, 512n])
      expect(await aggregator.presetParameters(PARAM_SET_SECURE_8192)).to.deep.equal([1_000_000n, 8192n])
    })

    it('rejects unknown presets', async () => {
      await expect(aggregator.presetParameters(7)).to.be.revertedWithCustomError(aggregator, 'UnsupportedParamSet')
    })
  })

  describe('maxScaleFactor', () => {
    it('returns the largest scale that keeps the aggregate inside (-t/2, t/2)', async () => {
      expect(await aggregator.maxScaleFactor(PARAM_SET_INSECURE_512, 3)).to.equal(16n)
      expect(await aggregator.maxScaleFactor(PARAM_SET_SECURE_8192, 10)).to.equal(49_999n)
    })

    it('returns zero when no scale factor works', async () => {
      expect(await aggregator.maxScaleFactor(PARAM_SET_INSECURE_512, 0)).to.equal(0n)
    })
  })

  describe('validate', () => {
    it('stores the round configuration', async () => {
      const e3Id = await requestRound()

      const config = await aggregator.rounds(e3Id)
      expect(config.numClients).to.equal(3n)
      expect(config.modelSize).to.equal(128n)
      expect(config.scaleFactor).to.equal(16n)
      expect(await aggregator.paramsHashes(e3Id)).to.not.equal(ethers.ZeroHash)
    })

    it('rejects a second configuration of the same E3', async () => {
      await requestRound()

      await expect(aggregator.validate(0, 0, '0x', '0x', encodeCustomParams(defaultConfig()))).to.be.revertedWithCustomError(
        aggregator,
        'E3AlreadyInitialized',
      )
    })

    it('rejects callers that are neither Interfold nor the owner', async () => {
      const [, other] = await ethers.getSigners()

      await expect(aggregator.connect(other).validate(0, 0, '0x', '0x', encodeCustomParams(defaultConfig()))).to.be.revertedWithCustomError(
        aggregator,
        'CallerNotAuthorized',
      )
    })

    it('rejects a round of one — the aggregate would reveal that client', async () => {
      await expect(requestRound({ numClients: 1 })).to.be.revertedWithCustomError(aggregator, 'InvalidNumClients')
    })

    it('rejects a model larger than one ciphertext', async () => {
      await expect(requestRound({ modelSize: 513 })).to.be.revertedWithCustomError(aggregator, 'InvalidModelSize')
      await expect(requestRound({ modelSize: 0 })).to.be.revertedWithCustomError(aggregator, 'InvalidModelSize')
    })

    it('accepts a model that fills the secure preset exactly', async () => {
      await requestRound({ modelSize: 8192, paramSet: PARAM_SET_SECURE_8192, scaleFactor: 32768 })
    })

    it('rejects a zero scale factor', async () => {
      await expect(requestRound({ scaleFactor: 0 })).to.be.revertedWithCustomError(aggregator, 'InvalidScaleFactor')
    })

    it('rejects a scale factor that lets the aggregate wrap modulo t', async () => {
      // 3 clients * 32 = 96, which is past t/2 = 50 for the insecure preset.
      await expect(requestRound({ scaleFactor: 32 })).to.be.revertedWithCustomError(aggregator, 'OverflowInvariantViolated')
      // The same scale factor is fine under the secure preset (t/2 = 500,000).
      await requestRound({ scaleFactor: 32, paramSet: PARAM_SET_SECURE_8192 })
    })
  })

  describe('publishInput', () => {
    it('accepts one ciphertext per client and grows the input tree', async () => {
      const e3Id = await requestRound()
      const [alice, bob] = await ethers.getSigners()

      const emptyRoot = await aggregator.inputRoot(e3Id)

      await expect(aggregator.connect(alice).publishInput(e3Id, INPUT)).to.emit(aggregator, 'InputPublished').withArgs(e3Id, CIPHERTEXT, 0n)
      await expect(aggregator.connect(bob).publishInput(e3Id, INPUT)).to.emit(aggregator, 'InputPublished').withArgs(e3Id, CIPHERTEXT, 1n)

      expect(await aggregator.inputCounts(e3Id)).to.equal(2n)
      expect(await aggregator.inputRoot(e3Id)).to.not.equal(emptyRoot)
    })

    it('rejects a second submission from the same client', async () => {
      const e3Id = await requestRound()
      await aggregator.publishInput(e3Id, INPUT)

      await expect(aggregator.publishInput(e3Id, INPUT)).to.be.revertedWithCustomError(aggregator, 'DuplicateSubmission')
    })

    it('rejects submissions once the round is full', async () => {
      const e3Id = await requestRound({ numClients: 2 })
      const [alice, bob, carol] = await ethers.getSigners()

      await aggregator.connect(alice).publishInput(e3Id, INPUT)
      await aggregator.connect(bob).publishInput(e3Id, INPUT)

      await expect(aggregator.connect(carol).publishInput(e3Id, INPUT)).to.be.revertedWithCustomError(aggregator, 'RoundAlreadyFull')
    })

    it('rejects empty input', async () => {
      const e3Id = await requestRound()

      await expect(aggregator.publishInput(e3Id, '0x')).to.be.revertedWithCustomError(aggregator, 'EmptyInputData')
    })

    it('rejects input for an unconfigured E3', async () => {
      await expect(aggregator.publishInput(42, INPUT)).to.be.revertedWithCustomError(aggregator, 'E3DoesNotExist')
    })

    it('rejects input before the committee key is published', async () => {
      const e3Id = await requestRound()
      await mockInterfold.setStage(1) // Requested

      await expect(aggregator.publishInput(e3Id, INPUT)).to.be.revertedWithCustomError(aggregator, 'KeyNotPublished')
    })

    it('rejects input outside the input window', async () => {
      const e3Id = await requestRound()
      const now = BigInt((await ethers.provider.getBlock('latest'))!.timestamp)

      await mockInterfold.setInputWindow(now + 1000n, now + 2000n)
      await expect(aggregator.publishInput(e3Id, INPUT)).to.be.revertedWithCustomError(aggregator, 'InputWindowNotOpen')

      await mockInterfold.setInputWindow(now - 2000n, now - 1000n)
      await expect(aggregator.publishInput(e3Id, INPUT)).to.be.revertedWithCustomError(aggregator, 'InputDeadlineReached')
    })

    it('rejects input whose bounds proof does not verify', async () => {
      const e3Id = await requestRound()
      await boundsVerifier.setShouldVerify(false)

      await expect(aggregator.publishInput(e3Id, INPUT)).to.be.revertedWithCustomError(aggregator, 'InvalidBoundsProof')
    })

    it("pins the proof to this round's clamp rather than the prover's", async () => {
      // A proof valid for some looser clamp must not pass: the contract supplies
      // max_grad_int itself, from the round's stored scale factor.
      const e3Id = await requestRound({ scaleFactor: 8 })
      await aggregator.publishInput(e3Id, INPUT)

      expect(await boundsVerifier.lastPublicInputsLength()).to.equal(3n)
      expect(await boundsVerifier.lastPublicInputs(0)).to.equal(ethers.zeroPadValue(ethers.toBeHex(8), 32))
      // ceil((7 * 8 + 50) / 100) + 1 = 3, matching quotientBoundFor in the SDK.
      expect(await boundsVerifier.lastPublicInputs(1)).to.equal(ethers.zeroPadValue(ethers.toBeHex(3), 32))
    })

    it('rejects an empty ciphertext even with a proof attached', async () => {
      const e3Id = await requestRound()

      await expect(aggregator.publishInput(e3Id, encodeInput(PROOF, '0x'))).to.be.revertedWithCustomError(aggregator, 'EmptyInputData')
    })

    it('rejects input when Interfold recorded a different BFV preset', async () => {
      // The overflow invariant was checked against t = 100; if the E3 actually runs
      // under the secure preset the round parameters are meaningless.
      const e3Id = await requestRound()
      await mockInterfold.setParamSet(PARAM_SET_SECURE_8192)

      await expect(aggregator.publishInput(e3Id, INPUT)).to.be.revertedWithCustomError(aggregator, 'ParamSetMismatch')
    })
  })

  describe('verify', () => {
    it('verifies a journal bound to the round params and input root', async () => {
      const e3Id = await requestRound()
      await aggregator.publishInput(e3Id, INPUT)

      expect(await aggregator.verify.staticCall(e3Id, ethers.keccak256(CIPHERTEXT), '0x')).to.equal(true)
    })

    it('rejects verification for an unconfigured E3', async () => {
      await expect(aggregator.verify(42, ethers.ZeroHash, '0x')).to.be.revertedWithCustomError(aggregator, 'E3DoesNotExist')
    })
  })
})
