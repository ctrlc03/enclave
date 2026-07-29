// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { getDeploymentChain, readDeploymentArgs, storeDeploymentArgs, updateE3Config } from '@interfold/contracts/scripts'
import { Interfold__factory as InterfoldFactory } from '@interfold/contracts/types'
import hre from 'hardhat'

import { FLAggregator__factory as FLAggregatorFactory } from '../types/factories/contracts'

const INTERFOLD_CONFIG_FILE = path.resolve(fileURLToPath(import.meta.url), '../../../../interfold.config.yaml')

/** Deployment names → keys in `interfold.config.yaml`. */
const CONTRACT_MAPPING: Record<string, string> = {
  FLAggregator: 'e3_program',
  Interfold: 'interfold',
  CiphernodeRegistryOwnable: 'ciphernode_registry',
  BondingRegistry: 'bonding_registry',
  SlashingManager: 'slashing_manager',
  MockUSDC: 'fee_token',
}

/**
 * Deploy FLAggregator against an already-deployed Interfold and register it as an
 * E3 Program. Interfold only accepts requests for registered programs.
 *
 * `IMAGE_ID` is the RISC Zero image ID of the WEFT guest, produced by
 * `interfold program compile` into `.interfold/generated/contracts/ImageID.sol`.
 * In dev mode the program server runs locally and proofs are mocked, so the image ID
 * is not meaningful — it defaults to zero when `USE_MOCKS` is set.
 */
export const deployWeftContracts = async () => {
  const { ethers } = await hre.network.connect()
  const [owner] = await ethers.getSigners()

  const chain = getDeploymentChain(hre)

  const interfoldAddress = readDeploymentArgs('Interfold', chain)?.address
  if (!interfoldAddress) {
    throw new Error('Interfold address not found, it must be deployed first')
  }
  const interfold = InterfoldFactory.connect(interfoldAddress, owner)

  const poseidonT3Address = readDeploymentArgs('PoseidonT3', chain)?.address
  if (!poseidonT3Address) {
    throw new Error('PoseidonT3 address not found, it must be deployed first')
  }

  const useMocks = Boolean(process.env.USE_MOCKS)
  if (!useMocks && !process.env.RISC0_VERIFIER_ADDRESS) {
    throw new Error('Set RISC0_VERIFIER_ADDRESS, or USE_MOCKS=true for a local devnet')
  }

  let verifierAddress = process.env.RISC0_VERIFIER_ADDRESS
  if (useMocks) {
    const verifier = await ethers.deployContract('MockRISC0Verifier')
    await verifier.waitForDeployment()
    verifierAddress = await verifier.getAddress()
  }

  const imageId = process.env.IMAGE_ID ?? (useMocks ? ethers.ZeroHash : undefined)
  if (!imageId) {
    throw new Error('Set IMAGE_ID to the RISC Zero image ID of the WEFT guest')
  }

  // The input-validity verifier is generated from the fold circuit by
  // scripts/compile_circuits.sh, and links a transcript library.
  const zkTranscriptLib = await ethers.deployContract('contracts/WeftVerifier.sol:ZKTranscriptLib')
  await zkTranscriptLib.waitForDeployment()

  const boundsVerifierFactory = await ethers.getContractFactory('HonkVerifier', {
    libraries: {
      'project/contracts/WeftVerifier.sol:ZKTranscriptLib': await zkTranscriptLib.getAddress(),
    },
  })
  const boundsVerifier = await boundsVerifierFactory.deploy()
  await boundsVerifier.waitForDeployment()
  const boundsVerifierAddress = await boundsVerifier.getAddress()

  storeDeploymentArgs({ address: boundsVerifierAddress, blockNumber: await ethers.provider.getBlockNumber() }, 'WeftBoundsVerifier', chain)

  const factory = await ethers.getContractFactory(
    FLAggregatorFactory.abi,
    FLAggregatorFactory.linkBytecode({
      'npm/poseidon-solidity@0.0.5/PoseidonT3.sol:PoseidonT3': poseidonT3Address,
    }),
    owner,
  )

  const aggregator = await factory.deploy(interfoldAddress, verifierAddress, boundsVerifierAddress, imageId)
  await aggregator.waitForDeployment()
  const aggregatorAddress = await aggregator.getAddress()

  const tx = await interfold.registerE3Program(aggregatorAddress)
  await tx.wait()

  if (!(await interfold.e3Programs(aggregatorAddress))) {
    throw new Error(`FLAggregator ${aggregatorAddress} was not registered on Interfold ${interfoldAddress}`)
  }

  storeDeploymentArgs(
    {
      address: aggregatorAddress,
      blockNumber: await ethers.provider.getBlockNumber(),
      constructorArgs: {
        interfold: interfoldAddress,
        verifier: verifierAddress,
        boundsVerifier: boundsVerifierAddress,
        imageId,
      },
    },
    'FLAggregator',
    chain,
  )

  console.log(`Deployed FLAggregator at ${aggregatorAddress}`)
  console.log(`  risc0 verifier  ${verifierAddress}`)
  console.log(`  bounds verifier ${boundsVerifierAddress}`)

  // Keep interfold.config.yaml in step with the chain, so the ciphernodes index the
  // addresses that were just deployed.
  updateE3Config(chain, INTERFOLD_CONFIG_FILE, CONTRACT_MAPPING)

  return aggregatorAddress
}
