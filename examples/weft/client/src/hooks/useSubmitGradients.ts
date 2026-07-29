// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { useCallback, useState } from 'react'

import { encryptGradients, submitGradients } from '@weft-e3/sdk'
import type { EncryptedSubmission, ParamSetId, ProveStage } from '@weft-e3/sdk'
import { useAccount, usePublicClient, useWalletClient } from 'wagmi'

import { CONTRACTS } from '@/lib/config'
import type { RoundConfig } from '@/lib/e3'
import { describeTxError } from '@/lib/request'

export type SubmitPhase = 'idle' | 'encrypting' | 'proving' | 'submitting' | 'confirming' | 'done' | 'error'

/** Human-readable label for each stage of the proving pipeline. */
const PROVE_LABELS: Record<ProveStage, string> = {
  starting: 'Loading the proving system',
  encryption: 'Proving the ciphertext is well-formed',
  bounds: 'Proving the gradients are in range',
  binding: 'Binding the two halves together',
  folding: 'Folding into one on-chain proof',
}

export interface SubmitState {
  phase: SubmitPhase
  /** Sub-step of `proving`, since that phase runs for over a minute. */
  detail: string | null
  /** The submission produced locally, kept so the UI can show what left the browser. */
  submission: EncryptedSubmission | null
  txHash: `0x${string}` | null
  error: string | null
}

const INITIAL: SubmitState = { phase: 'idle', detail: null, submission: null, txHash: null, error: null }

/**
 * Encrypt a gradient vector in the browser and publish it to FLAggregator.
 *
 * Encryption happens client-side, in WASM — the plaintext gradients never leave the
 * page, which is the whole point. The phases are exposed so the UI can narrate them.
 */
export function useSubmitGradients() {
  const { address } = useAccount()
  const { data: walletClient } = useWalletClient()
  const publicClient = usePublicClient()
  const [state, setState] = useState<SubmitState>(INITIAL)

  const reset = useCallback(() => setState(INITIAL), [])

  const submit = useCallback(
    async (gradients: Float32Array, e3Id: bigint, config: RoundConfig, publicKey: Uint8Array) => {
      if (!walletClient || !address) {
        setState({ ...INITIAL, phase: 'error', error: 'Connect a wallet first' })
        return
      }

      try {
        setState({ ...INITIAL, phase: 'encrypting' })

        // Encryption is fast; the proof that follows is not, so the stage callback
        // drives a sub-status the user can watch.
        const submission = await encryptGradients(
          gradients,
          publicKey,
          {
            e3Id,
            numClients: config.numClients,
            modelSize: config.modelSize,
            scaleFactor: config.scaleFactor,
            paramSet: config.paramSet as ParamSetId,
          },
          (stage) => setState((previous) => ({ ...previous, phase: 'proving', detail: PROVE_LABELS[stage] })),
        )

        setState({ phase: 'submitting', detail: null, submission, txHash: null, error: null })

        const txHash = await submitGradients(walletClient, e3Id, submission, CONTRACTS.e3Program, address)

        setState({ phase: 'confirming', detail: null, submission, txHash, error: null })
        const receipt = await publicClient?.waitForTransactionReceipt({ hash: txHash })

        // A reverted publishInput still returns a receipt; without this the UI reports
        // a submission that never landed, and ~90s of proving is thrown away silently.
        if (receipt && receipt.status !== 'success') {
          setState({
            phase: 'error',
            detail: null,
            submission,
            txHash,
            error: 'The submission reverted on chain. The proof and ciphertext are still here — retry without re-proving.',
          })
          return
        }

        setState({ phase: 'done', detail: null, submission, txHash, error: null })
      } catch (error) {
        setState((previous) => ({
          ...previous,
          phase: 'error',
          error: humanizeError(error),
        }))
      }
    },
    [walletClient, address, publicClient],
  )

  return { ...state, submit, reset }
}

/** Surface the contract's custom errors rather than a wall of viem output. */
function humanizeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)

  if (message.includes('InvalidBoundsProof')) return 'The input-validity proof was rejected on-chain.'
  if (message.includes('exceeds the round clamp')) return 'A gradient falls outside the round clamp, so no valid proof exists.'
  if (message.includes('DuplicateSubmission')) return 'This address already submitted for the round.'
  if (message.includes('RoundAlreadyFull')) return 'The round already has all the clients it expects.'
  if (message.includes('KeyNotPublished')) return 'The committee has not published its key yet.'
  if (message.includes('InputWindowNotOpen')) return 'The input window has not opened yet.'
  if (message.includes('InputDeadlineReached'))
    return 'The input window closed before this landed, so the round will run without this hospital.'
  if (message.includes('ParamSetMismatch')) return 'The round was sized against a different BFV preset.'

  // Wallet, gas and RPC failures are not specific to WEFT; describeTxError covers them
  // and keeps the fallback to one readable line instead of viem's full output.
  return describeTxError(error)
}
