// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineChain } from 'viem'

const WEFT_ROOT = path.resolve(fileURLToPath(import.meta.url), '../../..')

export interface Contracts {
  interfold: `0x${string}`
  ciphernodeRegistry: `0x${string}`
  feeToken: `0x${string}`
  e3Program: `0x${string}`
}

/**
 * Resolve contract addresses, preferring explicit env vars and otherwise reading the
 * ones the deploy wrote into interfold.config.yaml. That file is the source of truth
 * for the ciphernodes, so reading it keeps scripts and nodes in agreement without
 * anyone copying addresses around.
 */
export function loadContracts(): Contracts {
  const fromEnv = {
    interfold: process.env.INTERFOLD_ADDRESS,
    ciphernodeRegistry: process.env.REGISTRY_ADDRESS,
    feeToken: process.env.FEE_TOKEN_ADDRESS,
    e3Program: process.env.E3_PROGRAM_ADDRESS,
  }

  if (Object.values(fromEnv).every(Boolean)) {
    return fromEnv as Contracts
  }

  const config = readFileSync(path.join(WEFT_ROOT, 'interfold.config.yaml'), 'utf8')

  const read = (key: string): `0x${string}` => {
    const match = config.match(new RegExp(`^ {6}${key}:\\s*\\n\\s*address:\\s*['"]?(0x[0-9a-fA-F]{40})`, 'm'))
    if (!match) {
      throw new Error(`Could not read ${key} from interfold.config.yaml — has the deploy run? (pnpm dev:ciphernodes)`)
    }
    return match[1] as `0x${string}`
  }

  return {
    interfold: (fromEnv.interfold as `0x${string}`) ?? read('interfold'),
    ciphernodeRegistry: (fromEnv.ciphernodeRegistry as `0x${string}`) ?? read('ciphernode_registry'),
    feeToken: (fromEnv.feeToken as `0x${string}`) ?? read('fee_token'),
    e3Program: (fromEnv.e3Program as `0x${string}`) ?? read('e3_program'),
  }
}

export function weftChain() {
  const id = Number(process.env.CHAIN_ID ?? 31337)
  return defineChain({
    id,
    name: id === 31337 ? 'Anvil' : `Chain ${id}`,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [process.env.RPC_URL ?? 'http://localhost:8545'] } },
  })
}
