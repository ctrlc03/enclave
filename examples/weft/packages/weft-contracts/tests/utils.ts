// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { network } from 'hardhat'
import { zeroHash } from 'viem'
import type { FLAggregator, HonkVerifier, MockBoundsVerifier, MockInterfold, MockRISC0Verifier, PoseidonT3 } from '../types'

export const { ethers } = await network.connect()
export const abiCoder = ethers.AbiCoder.defaultAbiCoder()

export const PARAM_SET_INSECURE_512 = 0
export const PARAM_SET_SECURE_8192 = 1

/** Mirrors `crates/fhe-params/src/constants.rs` (threshold submodules). */
export const PLAINTEXT_MODULUS = {
  [PARAM_SET_INSECURE_512]: 100n,
  [PARAM_SET_SECURE_8192]: 1_000_000n,
}

export interface RoundConfig {
  numClients: number
  modelSize: number
  scaleFactor: number
  paramSet: number
}

/** ABI-encode a `publishInput` payload: `(proof, ciphertext)`. */
export function encodeInput(proof: string, ciphertext: string): string {
  return abiCoder.encode(['bytes', 'bytes'], [proof, ciphertext])
}

export function encodeCustomParams(config: RoundConfig): string {
  return abiCoder.encode(
    ['uint32', 'uint32', 'uint32', 'uint8'],
    [config.numClients, config.modelSize, config.scaleFactor, config.paramSet],
  )
}

export async function deployContract(contractName: string) {
  const contract = await ethers.deployContract(contractName)
  await contract.waitForDeployment()

  return contract
}

export async function deployPoseidonT3() {
  return (await deployContract('PoseidonT3')) as unknown as PoseidonT3
}

export async function deployMockInterfold() {
  return (await deployContract('MockInterfold')) as unknown as MockInterfold
}

export async function deployMockRISC0Verifier() {
  return (await deployContract('MockRISC0Verifier')) as unknown as MockRISC0Verifier
}

/**
 * Deploy the stub input-validity verifier.
 *
 * `publishInput`'s behaviour is independent of whether a proof is genuine, and real
 * proofs take ~90s to produce — so these tests use the stub and assert the contract
 * passes the right public inputs. The generated Honk verifier is exercised separately.
 */
export async function deployBoundsVerifier() {
  return (await deployContract('MockBoundsVerifier')) as unknown as MockBoundsVerifier
}

/**
 * Deploy the generated Honk verifier — the one that actually runs on-chain.
 *
 * Used by the fixture test, which is the only place that checks a real proof against
 * real Solidity. A mismatch in public-input encoding between the SDK and the contract
 * would show up nowhere else.
 */
export async function deployRealBoundsVerifier() {
  const zkTranscriptLib = await deployContract('contracts/WeftVerifier.sol:ZKTranscriptLib')

  const factory = await ethers.getContractFactory('HonkVerifier', {
    libraries: {
      'project/contracts/WeftVerifier.sol:ZKTranscriptLib': await zkTranscriptLib.getAddress(),
    },
  })
  const verifier = await factory.deploy()
  await verifier.waitForDeployment()

  return verifier as unknown as HonkVerifier
}

export async function deployFLAggregator(
  contracts: {
    mockInterfold?: MockInterfold
    verifier?: MockRISC0Verifier
    poseidonT3?: PoseidonT3
    boundsVerifier?: MockBoundsVerifier | HonkVerifier
  } = {},
) {
  const poseidonT3 = contracts.poseidonT3 ?? (await deployPoseidonT3())
  const mockInterfold = contracts.mockInterfold ?? (await deployMockInterfold())
  const verifier = contracts.verifier ?? (await deployMockRISC0Verifier())
  const boundsVerifier = contracts.boundsVerifier ?? (await deployBoundsVerifier())

  const factory = await ethers.getContractFactory('FLAggregator', {
    libraries: {
      'npm/poseidon-solidity@0.0.5/PoseidonT3.sol:PoseidonT3': await poseidonT3.getAddress(),
    },
  })

  const aggregator = await factory.deploy(
    await mockInterfold.getAddress(),
    await verifier.getAddress(),
    await boundsVerifier.getAddress(),
    zeroHash,
  )
  await aggregator.waitForDeployment()

  return {
    aggregator: aggregator as unknown as FLAggregator,
    mockInterfold,
    verifier,
    poseidonT3,
    boundsVerifier: boundsVerifier as MockBoundsVerifier,
  }
}
