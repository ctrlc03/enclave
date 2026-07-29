// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import type { HardhatUserConfig } from 'hardhat/config'
import { cleanDeploymentsTask } from '@interfold/contracts/tasks/utils'
import { ciphernodeAdd, ciphernodeAdminAdd, ciphernodeMintTokens } from '@interfold/contracts/tasks/ciphernode'
import hardhatToolboxMochaEthersPlugin from '@nomicfoundation/hardhat-toolbox-mocha-ethers'
import dotenv from 'dotenv'

dotenv.config()

const mnemonic = process.env.MNEMONIC ?? 'test test test test test test test test test test test junk'

const config: HardhatUserConfig = {
  plugins: [hardhatToolboxMochaEthersPlugin],
  tasks: [cleanDeploymentsTask, ciphernodeAdd, ciphernodeAdminAdd, ciphernodeMintTokens],
  networks: {
    default: {
      accounts: { mnemonic },
      chainId: 31337,
      type: 'edr-simulated',
      chainType: 'l1',
    },
    localhost: {
      accounts: { mnemonic },
      chainId: 31337,
      type: 'http',
      url: process.env.RPC_URL ?? 'http://localhost:8545',
      timeout: 60000,
    },
  },
  paths: {
    artifacts: './artifacts',
    cache: './cache',
    sources: './contracts',
    tests: './tests',
  },
  typechain: {
    outDir: './types',
    tsNocheck: false,
  },
  solidity: {
    version: '0.8.28',
    npmFilesToBuild: [
      'poseidon-solidity/PoseidonT3.sol',
      '@openzeppelin/contracts/proxy/transparent/ProxyAdmin.sol',
      '@openzeppelin/contracts/proxy/transparent/TransparentUpgradeableProxy.sol',
      '@interfold/contracts/contracts/Interfold.sol',
      '@interfold/contracts/contracts/lib/InterfoldPricing.sol',
      '@interfold/contracts/contracts/registry/CiphernodeRegistryOwnable.sol',
      '@interfold/contracts/contracts/registry/BondingRegistry.sol',
      '@interfold/contracts/contracts/slashing/SlashingManager.sol',
      '@interfold/contracts/contracts/token/InterfoldToken.sol',
      '@interfold/contracts/contracts/token/InterfoldTicketToken.sol',
      '@interfold/contracts/contracts/test/MockCiphernodeRegistry.sol',
      '@interfold/contracts/contracts/test/MockComputeProvider.sol',
      '@interfold/contracts/contracts/test/MockDecryptionVerifier.sol',
      '@interfold/contracts/contracts/test/MockDkgFoldAttestationVerifier.sol',
      '@interfold/contracts/contracts/test/MockPkVerifier.sol',
      '@interfold/contracts/contracts/test/MockE3Program.sol',
      '@interfold/contracts/contracts/test/MockSlashingVerifier.sol',
      '@interfold/contracts/contracts/test/MockStableToken.sol',
      '@interfold/contracts/contracts/verifiers/bfv/BfvDecryptionVerifier.sol',
      '@interfold/contracts/contracts/verifiers/bfv/BfvPkVerifier.sol',
      '@interfold/contracts/contracts/verifiers/bfv/honk/DkgAggregatorVerifier.sol',
      '@interfold/contracts/contracts/verifiers/bfv/honk/DecryptionAggregatorVerifier.sol',
    ],
    settings: {
      optimizer: {
        enabled: true,
        runs: 100,
      },
      metadata: {
        bytecodeHash: 'none',
      },
    },
  },
}

export default config
