// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { useCallback, useEffect, useMemo, useState } from 'react'

import { FL_AGGREGATOR_ABI, decodeAggregates, decodePlaintextVector, getPreset } from '@weft-e3/sdk'
import type { ParamSetId } from '@weft-e3/sdk'
import { usePublicClient } from 'wagmi'

import { CONTRACTS } from '@/lib/config'
import { HOSPITALS } from '@/lib/content/hospitals'
import { E3Stage, INTERFOLD_ABI, REGISTRY_ABI, type RoundConfig } from '@/lib/e3'

export interface RoundState {
  /** The E3 currently being tracked, or null if no round has been requested. */
  e3Id: bigint | null
  stage: E3Stage
  config: RoundConfig | null
  /** Threshold BFV public key, once the committee has published it. */
  publicKey: Uint8Array | null
  /** Addresses that have already submitted this round. */
  submitted: `0x${string}`[]
  inputCount: number
  inputWindow: [bigint, bigint] | null
  /** Averaged gradients, once the aggregate has been decrypted. */
  aggregate: Float32Array | null
  loading: boolean
  error: string | null
}

const EMPTY: RoundState = {
  e3Id: null,
  stage: E3Stage.None,
  config: null,
  publicKey: null,
  submitted: [],
  inputCount: 0,
  inputWindow: null,
  aggregate: null,
  loading: true,
  error: null,
}

const POLL_INTERVAL_MS = 4000

/**
 * Track the latest WEFT round by polling chain state.
 *
 * Polling rather than subscribing: a round changes stage a handful of times over
 * several minutes, so a 4s poll is simpler than websocket plumbing and survives the
 * anvil restarts that a local devnet sees constantly.
 */
export function useRound(): RoundState & { refresh: () => void } {
  const publicClient = usePublicClient()
  const [state, setState] = useState<RoundState>(EMPTY)
  const [nonce, setNonce] = useState(0)

  const refresh = useCallback(() => setNonce((value) => value + 1), [])

  useEffect(() => {
    if (!publicClient) return
    let cancelled = false

    const read = async () => {
      try {
        const nextId = (await publicClient.readContract({
          address: CONTRACTS.interfold,
          abi: INTERFOLD_ABI,
          functionName: 'nexte3Id',
        })) as bigint

        if (nextId === 0n) {
          if (!cancelled) setState({ ...EMPTY, loading: false })
          return
        }

        // Track the most recent round; the demo only ever runs one at a time.
        const e3Id = nextId - 1n

        const [stage, e3, rounds, inputCount] = await Promise.all([
          publicClient.readContract({
            address: CONTRACTS.interfold,
            abi: INTERFOLD_ABI,
            functionName: 'getE3Stage',
            args: [e3Id],
          }) as Promise<number>,
          publicClient.readContract({
            address: CONTRACTS.interfold,
            abi: INTERFOLD_ABI,
            functionName: 'getE3',
            args: [e3Id],
          }) as Promise<{
            inputWindow: readonly [bigint, bigint]
            plaintextOutput: `0x${string}`
          }>,
          publicClient.readContract({
            address: CONTRACTS.e3Program,
            abi: FL_AGGREGATOR_ABI,
            functionName: 'rounds',
            args: [e3Id],
          }) as Promise<readonly [number, number, number, number]>,
          publicClient.readContract({
            address: CONTRACTS.e3Program,
            abi: FL_AGGREGATOR_ABI,
            functionName: 'inputCounts',
            args: [e3Id],
          }) as Promise<bigint>,
        ])

        // `validate` requires numClients >= 2, so zero means the round was never
        // configured on this FLAggregator.
        const config: RoundConfig | null =
          Number(rounds[0]) === 0
            ? null
            : {
                numClients: Number(rounds[0]),
                modelSize: Number(rounds[1]),
                scaleFactor: Number(rounds[2]),
                paramSet: Number(rounds[3]),
              }

        const [publicKey, submitted] = await Promise.all([readPublicKey(publicClient, e3Id), readSubmitters(publicClient, e3Id)])

        // The aggregate only exists once the committee has decrypted it.
        let aggregate: Float32Array | null = null
        if (config && e3.plaintextOutput && e3.plaintextOutput !== '0x') {
          try {
            const coefficients = decodePlaintextVector(e3.plaintextOutput)
            aggregate = decodeAggregates(
              coefficients,
              config.modelSize,
              config.numClients,
              config.scaleFactor,
              getPreset(config.paramSet as ParamSetId).plaintextModulus,
            )
          } catch {
            // A partially-written output is expected mid-transition; retry next poll.
            aggregate = null
          }
        }

        if (cancelled) return
        setState({
          e3Id,
          stage: stage as E3Stage,
          config,
          publicKey,
          submitted,
          inputCount: Number(inputCount),
          inputWindow: [e3.inputWindow[0], e3.inputWindow[1]],
          aggregate,
          loading: false,
          error: null,
        })
      } catch (error) {
        if (cancelled) return
        setState((previous) => ({
          ...previous,
          loading: false,
          error: error instanceof Error ? error.message : String(error),
        }))
      }
    }

    void read()
    const timer = setInterval(read, POLL_INTERVAL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [publicClient, nonce])

  return useMemo(() => ({ ...state, refresh }), [state, refresh])
}

/** The committee key is only carried in the `CommitteePublished` event, not in storage. */
async function readPublicKey(publicClient: NonNullable<ReturnType<typeof usePublicClient>>, e3Id: bigint): Promise<Uint8Array | null> {
  const logs = await publicClient.getLogs({
    address: CONTRACTS.ciphernodeRegistry,
    event: REGISTRY_ABI[0],
    args: { e3Id },
    fromBlock: 0n,
    toBlock: 'latest',
  })

  const publicKey = logs.at(-1)?.args?.publicKey
  if (!publicKey) return null

  return hexToBytes(publicKey as `0x${string}`)
}

/**
 * Which hospitals have published.
 *
 * `InputPublished` does not carry the sender, so rather than resolving each log to its
 * transaction we ask the contract directly about the addresses we care about.
 */
async function readSubmitters(publicClient: NonNullable<ReturnType<typeof usePublicClient>>, e3Id: bigint): Promise<`0x${string}`[]> {
  const flags = await Promise.all(
    HOSPITALS.map(
      (hospital) =>
        publicClient.readContract({
          address: CONTRACTS.e3Program,
          abi: FL_AGGREGATOR_ABI,
          functionName: 'submitted',
          args: [e3Id, hospital.address],
        }) as Promise<boolean>,
    ),
  )

  return HOSPITALS.filter((_, index) => flags[index]).map((hospital) => hospital.address)
}

function hexToBytes(hex: `0x${string}`): Uint8Array {
  const body = hex.slice(2)
  const bytes = new Uint8Array(body.length / 2)
  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = parseInt(body.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}
