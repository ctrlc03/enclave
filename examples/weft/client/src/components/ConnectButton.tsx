// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React from 'react'

import { useAccount, useConnect, useDisconnect } from 'wagmi'

/**
 * Minimal wallet connect.
 *
 * Deliberately not ConnectKit: it resolves ENS names against mainnet no matter which
 * chain is configured, which on a devnet means a stream of CORS-blocked, rate-limited
 * requests to a public RPC. A devnet has no ENS to resolve anyway.
 */
const ConnectButton: React.FC = () => {
  const { address, isConnected } = useAccount()
  const { connect, connectors, isPending } = useConnect()
  const { disconnect } = useDisconnect()

  if (isConnected && address) {
    return (
      <button className='btn ghost sm' onClick={() => disconnect()} title={address}>
        <span className='mono' style={{ fontSize: 11 }}>
          {address.slice(0, 6)}…{address.slice(-4)}
        </span>
      </button>
    )
  }

  const injected = connectors.find((connector) => connector.type === 'injected') ?? connectors[0]

  return (
    <button className='btn sm' disabled={!injected || isPending} onClick={() => injected && connect({ connector: injected })}>
      {isPending ? 'Connecting…' : 'Connect wallet'}
    </button>
  )
}

export default ConnectButton
