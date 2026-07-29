// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { useCallback, useState } from 'react'

import { useAccount, usePublicClient, useWalletClient } from 'wagmi'

import { CONTRACTS } from '@/lib/config'
import { ERC20_ABI, INTERFOLD_ABI } from '@/lib/e3'
import { buildRequestParams, describeTxError, formatToken } from '@/lib/request'

export { DEMO_ROUND } from '@/lib/request'

export type StartPhase = 'idle' | 'quoting' | 'approving' | 'requesting' | 'done' | 'error'

export interface StartState {
  phase: StartPhase
  error: string | null
  /** What the current phase is waiting on, for the line next to the button. */
  detail: string | null
}

const LABELS: Record<StartPhase, string | null> = {
  idle: null,
  quoting: 'Asking Interfold what the round costs…',
  approving: 'Approving the fee — confirm in your wallet…',
  requesting: 'Opening the round — confirm in your wallet…',
  done: 'Round opened. Committee formation starts now.',
  error: null,
}

/**
 * Open a round from the browser.
 *
 * Anyone who can pay the Interfold fee can open a round -- there is no privileged
 * requester -- so the connected wallet just needs fee tokens.
 */
export function useStartRound() {
  const { address } = useAccount()
  const { data: walletClient } = useWalletClient()
  const publicClient = usePublicClient()
  const [state, setState] = useState<StartState>({ phase: 'idle', error: null, detail: null })

  const set = (phase: StartPhase, error: string | null = null) => setState({ phase, error, detail: LABELS[phase] })

  const start = useCallback(async () => {
    if (!walletClient || !address || !publicClient) {
      set('error', 'Connect a wallet first.')
      return
    }

    try {
      set('quoting')
      const requestParams = await buildRequestParams(publicClient)

      const quote = (await publicClient.readContract({
        address: CONTRACTS.interfold,
        abi: INTERFOLD_ABI,
        functionName: 'getE3Quote',
        args: [requestParams],
      })) as bigint

      // Check the balance before signing anything. `approve` does not touch the balance,
      // so without this the wallet signs one transaction, then the `request` reverts --
      // which reads as the button doing nothing at all.
      const [balance, allowance, decimals, symbol] = await Promise.all([
        publicClient.readContract({
          address: CONTRACTS.feeToken,
          abi: ERC20_ABI,
          functionName: 'balanceOf',
          args: [address],
        }) as Promise<bigint>,
        publicClient.readContract({
          address: CONTRACTS.feeToken,
          abi: ERC20_ABI,
          functionName: 'allowance',
          args: [address, CONTRACTS.interfold],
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

      if (balance < quote) {
        set(
          'error',
          `A round costs ${formatToken(quote, decimals, symbol)} and this account holds ${formatToken(balance, decimals, symbol)}. ` +
            `Fee tokens are minted to anvil account 0 by the deploy; send some to ${address.slice(0, 6)}…${address.slice(-4)}, ` +
            `or connect account 0 instead.`,
        )
        return
      }

      // Approving is only needed when the standing allowance is short. Skipping it saves
      // a wallet prompt on every round after the first.
      if (allowance < quote) {
        set('approving')
        const approveHash = await walletClient.writeContract({
          address: CONTRACTS.feeToken,
          abi: ERC20_ABI,
          functionName: 'approve',
          args: [CONTRACTS.interfold, quote],
          account: address,
          chain: walletClient.chain,
        })

        // The approval has to be mined before the request, or it reverts with
        // ERC20InsufficientAllowance.
        const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash })
        if (approveReceipt.status !== 'success') {
          set('error', 'The fee approval transaction reverted. Nothing was charged.')
          return
        }
      }

      set('requesting')
      const requestHash = await walletClient.writeContract({
        address: CONTRACTS.interfold,
        abi: INTERFOLD_ABI,
        functionName: 'request',
        args: [requestParams],
        account: address,
        chain: walletClient.chain,
      })

      // A reverted request used to sail through as success, leaving the page waiting for
      // a round that was never created.
      const requestReceipt = await publicClient.waitForTransactionReceipt({ hash: requestHash })
      if (requestReceipt.status !== 'success') {
        set('error', 'The round request reverted on chain. Check the devnet logs for the reason.')
        return
      }

      set('done')
    } catch (error) {
      set('error', describeTxError(error))
    }
  }, [walletClient, address, publicClient])

  return { ...state, start, reset: () => set('idle') }
}
