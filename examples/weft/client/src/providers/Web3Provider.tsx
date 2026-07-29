// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React from 'react'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { WagmiProvider, createConfig, http } from 'wagmi'
import { injected } from 'wagmi/connectors'

import { RPC_URL, chain } from '@/lib/config'

// Only the devnet chain is configured. Nothing here should ever reach out to a public
// RPC — if a request to mainnet appears in the console, some component is querying
// chain 1 (usually for ENS) and should be replaced.
const config = createConfig({
  chains: [chain],
  connectors: [injected()],
  transports: {
    [chain.id]: http(RPC_URL),
  },
})

const queryClient = new QueryClient()

export const Web3Provider: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <WagmiProvider config={config}>
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  </WagmiProvider>
)
