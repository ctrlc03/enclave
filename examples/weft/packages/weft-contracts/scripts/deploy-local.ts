// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { deployInterfold } from '@interfold/contracts/scripts'

import { deployWeftContracts } from '../deploy/weft'

/**
 * Deploy the whole local stack: the Interfold protocol with mocks, then FLAggregator.
 *
 * Mocks are used for the on-chain ZK verifiers so a devnet run does not need compiled
 * circuits; the FHE and threshold decryption are still real.
 */
async function main() {
  const hre = await import('hardhat')
  const { ethers } = await hre.default.network.connect()

  const [deployer] = await ethers.getSigners()
  console.log('Deploying with account:', deployer.address)

  await deployInterfold(true, false)
  await deployWeftContracts()
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
