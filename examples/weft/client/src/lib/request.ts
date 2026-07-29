// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * Building and pricing a round request.
 *
 * Shared by `useRoundCost` (which quotes before anything is signed) and `useStartRound`
 * (which sends it), so the fee shown on the page is the fee that gets charged.
 */

import { ParamSet, getPreset, maxScaleFactor, quantizeBound, validateOverflowInvariant } from '@weft-e3/sdk'
import type { PublicClient } from 'viem'
import { encodeAbiParameters } from 'viem'

import { CONTRACTS } from '@/lib/config'

/** Defaults for a demo round; small enough to be quick, large enough to be real. */
export const DEMO_ROUND = {
  numClients: 3,
  modelSize: 16,
  paramSet: ParamSet.InsecureThreshold512,
  /**
   * Seconds the input window stays open, measured from when the round is requested.
   *
   * It has to cover the DKG (6-15 minutes) plus one proof per hospital (~90s each) --
   * a hospital that misses the window cannot submit at all. It is also a floor on how
   * long the round takes, because Interfold rejects the ciphertext output until the
   * window has closed; the server aggregates as soon as the last gradient lands and
   * then holds the publish. See `DEFAULT_INPUT_WINDOW_SECONDS` in the coordinator.
   */
  durationSeconds: 900,
  /** Committee size enum — 0 is Minimum. */
  committeeSize: 0,
} as const

export type RequestParams = {
  committeeSize: number
  inputWindow: readonly [bigint, bigint]
  e3Program: `0x${string}`
  paramSet: number
  computeProviderParams: `0x${string}`
  customParams: `0x${string}`
}

/** The scale factor the demo round is sized at, or an explanation of why there isn't one. */
export function resolveScaleFactor(): number {
  const preset = getPreset(DEMO_ROUND.paramSet)

  const scaleFactor = maxScaleFactor(preset.plaintextModulus, DEMO_ROUND.numClients)
  if (scaleFactor === null) {
    throw new Error(`${preset.name} cannot represent ${DEMO_ROUND.numClients} clients without overflowing the plaintext modulus.`)
  }

  validateOverflowInvariant(preset.plaintextModulus, DEMO_ROUND.numClients, quantizeBound(scaleFactor))
  return scaleFactor
}

/**
 * Assemble the request the demo sends.
 *
 * The input window is anchored to chain time rather than the browser's, because that is
 * what `FLAggregator.publishInput` compares against.
 */
export async function buildRequestParams(publicClient: PublicClient): Promise<RequestParams> {
  const scaleFactor = resolveScaleFactor()
  const now = await publicClient.getBlock().then((block) => block.timestamp)

  return {
    committeeSize: DEMO_ROUND.committeeSize,
    inputWindow: [now + 15n, now + 15n + BigInt(DEMO_ROUND.durationSeconds)] as const,
    e3Program: CONTRACTS.e3Program,
    paramSet: DEMO_ROUND.paramSet,
    // 32 zero bytes — the mock compute provider params used on a devnet.
    computeProviderParams: `0x${'00'.repeat(32)}`,
    customParams: encodeAbiParameters(
      [{ type: 'uint32' }, { type: 'uint32' }, { type: 'uint32' }, { type: 'uint8' }],
      [DEMO_ROUND.numClients, DEMO_ROUND.modelSize, scaleFactor, DEMO_ROUND.paramSet],
    ),
  }
}

/** Render a token amount without pulling in a formatting dependency. */
export function formatToken(amount: bigint, decimals: number, symbol: string): string {
  if (decimals === 0) return `${amount.toString()} ${symbol}`

  const unit = 10n ** BigInt(decimals)
  const whole = amount / unit
  const fraction = amount % unit

  if (fraction === 0n) return `${whole.toString()} ${symbol}`

  // Two decimal places is enough to tell "some" from "none", which is all this is for.
  const trimmed = (fraction * 100n) / unit
  return `${whole.toString()}.${trimmed.toString().padStart(2, '0')} ${symbol}`
}

/**
 * Turn a wallet or node error into something a person can act on.
 *
 * viem's messages are long and lead with the ABI signature, so the useful sentence is
 * usually several lines down. These are the failures this demo actually produces.
 */
export function describeTxError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)

  if (/User rejected|denied transaction|UserRejected/i.test(message)) {
    return 'Transaction rejected in the wallet.'
  }
  if (/ERC20InsufficientBalance|transfer amount exceeds balance/i.test(message)) {
    return 'Not enough fee tokens to pay for a round.'
  }
  if (/ERC20InsufficientAllowance|insufficient allowance/i.test(message)) {
    return 'The fee approval did not go through. Try again.'
  }
  if (/insufficient funds for gas|insufficient funds for intrinsic/i.test(message)) {
    return 'Not enough ETH to pay gas. Fund this account on the devnet.'
  }
  if (/chain (mismatch|.*does not match)|ChainMismatch/i.test(message)) {
    return 'The wallet is on the wrong network. Switch it to Anvil (chain 31337).'
  }
  if (/nonce too (low|high)/i.test(message)) {
    return 'Wallet nonce is out of sync. Reset the account in the wallet and retry.'
  }
  if (/HTTP request failed|fetch failed|Connection refused|ECONNREFUSED/i.test(message)) {
    return 'Cannot reach the devnet RPC at localhost:8545. Is `pnpm dev:all` running?'
  }

  // Fall back to the first line, which is viem's own summary.
  return message.split('\n')[0].slice(0, 200)
}
