// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { defineChain } from 'viem'

function required(name: string, value: string | undefined): `0x${string}` {
  if (!value) {
    throw new Error(`${name} is not set — copy client/.env.example to client/.env (see examples/weft/README.md)`)
  }
  return value as `0x${string}`
}

export const CONTRACTS = {
  interfold: required('VITE_INTERFOLD_ADDRESS', import.meta.env.VITE_INTERFOLD_ADDRESS),
  ciphernodeRegistry: required('VITE_REGISTRY_ADDRESS', import.meta.env.VITE_REGISTRY_ADDRESS),
  feeToken: required('VITE_FEE_TOKEN_ADDRESS', import.meta.env.VITE_FEE_TOKEN_ADDRESS),
  e3Program: required('VITE_E3_PROGRAM_ADDRESS', import.meta.env.VITE_E3_PROGRAM_ADDRESS),
} as const

export const RPC_URL = import.meta.env.VITE_RPC_URL || 'http://localhost:8545'
export const CHAIN_ID = Number(import.meta.env.VITE_CHAIN_ID || 31337)

export const chain = defineChain({
  id: CHAIN_ID,
  name: CHAIN_ID === 31337 ? 'Anvil' : `Chain ${CHAIN_ID}`,
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
})
