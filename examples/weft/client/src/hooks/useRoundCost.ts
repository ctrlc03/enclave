// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { useEffect, useState } from 'react'

import { useAccount, usePublicClient } from 'wagmi'

import { CONTRACTS } from '@/lib/config'
import { ERC20_ABI, INTERFOLD_ABI } from '@/lib/e3'
import { buildRequestParams, describeTxError, formatToken } from '@/lib/request'

export interface RoundCost {
  /** Fee Interfold quotes for the demo round, in fee-token base units. */
  fee: bigint | null
  balance: bigint | null
  decimals: number
  symbol: string
  /** False only when both numbers are known and the balance is short. */
  affordable: boolean
  feeLabel: string | null
  balanceLabel: string | null
  loading: boolean
  error: string | null
}

const EMPTY: RoundCost = {
  fee: null,
  balance: null,
  decimals: 18,
  symbol: 'FEE',
  affordable: true,
  feeLabel: null,
  balanceLabel: null,
  loading: true,
  error: null,
}

/**
 * What a round costs and whether the connected wallet can cover it.
 *
 * Quoted up front rather than discovered on failure. `approve` succeeds no matter what
 * the balance is, so an unfunded wallet otherwise gets through the whole flow and only
 * fails at `request` -- which looks like the button doing nothing.
 */
export function useRoundCost(): RoundCost {
  const { address, isConnected } = useAccount()
  const publicClient = usePublicClient()
  const [state, setState] = useState<RoundCost>(EMPTY)

  useEffect(() => {
    if (!publicClient || !isConnected || !address) {
      setState({ ...EMPTY, loading: false })
      return
    }

    let cancelled = false

    const read = async () => {
      try {
        const params = await buildRequestParams(publicClient)

        const [fee, balance, decimals, symbol] = await Promise.all([
          publicClient.readContract({
            address: CONTRACTS.interfold,
            abi: INTERFOLD_ABI,
            functionName: 'getE3Quote',
            args: [params],
          }) as Promise<bigint>,
          publicClient.readContract({
            address: CONTRACTS.feeToken,
            abi: ERC20_ABI,
            functionName: 'balanceOf',
            args: [address],
          }) as Promise<bigint>,
          publicClient
            .readContract({ address: CONTRACTS.feeToken, abi: ERC20_ABI, functionName: 'decimals' })
            .then(Number)
            .catch(() => 18),
          publicClient
            .readContract({ address: CONTRACTS.feeToken, abi: ERC20_ABI, functionName: 'symbol' })
            .then(String)
            .catch(() => 'FEE'),
        ])

        if (cancelled) return
        setState({
          fee,
          balance,
          decimals,
          symbol,
          affordable: balance >= fee,
          feeLabel: formatToken(fee, decimals, symbol),
          balanceLabel: formatToken(balance, decimals, symbol),
          loading: false,
          error: null,
        })
      } catch (error) {
        if (cancelled) return
        setState({ ...EMPTY, loading: false, error: describeTxError(error) })
      }
    }

    // Re-read on a timer so funding the account, or switching to one that is funded,
    // clears the warning without a page reload.
    void read()
    const timer = setInterval(read, 10_000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [publicClient, address, isConnected])

  return state
}
