// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import {
  DEFAULT_COMPUTE_PROVIDER_PARAMS,
  InterfoldEventType,
  RegistryEventType,
  calculateInputWindow,
  encodeComputeProviderParams,
} from '@interfold/sdk'
import type { InterfoldSDK } from '@interfold/sdk'
import type { AllEventTypes, InterfoldEvent } from '@interfold/sdk/events'
import {
  ParamSet,
  applyGradientUpdate,
  assertPresetMatchesRuntime,
  decodeAggregates,
  decodePlaintextVector,
  getPreset,
  maxScaleFactor,
  quantizeBound,
  validateOverflowInvariant,
} from '@weft-e3/sdk'
import type { ParamSetId } from '@weft-e3/sdk'
import { encodeAbiParameters, hexToBytes } from 'viem'

/** How a round is configured before it is requested. */
export interface RoundOptions {
  /** Address of the deployed FLAggregator. */
  aggregatorAddress: `0x${string}`
  /** Number of participating clients. */
  numClients: number
  /** Number of model parameters; must fit in one ciphertext. */
  modelSize: number
  /** BFV preset. Defaults to the insecure dev preset for local runs. */
  paramSet?: ParamSetId
  /**
   * Fixed-point scale `S`. Defaults to the largest power of two the preset admits for
   * `numClients` — a bigger `S` means finer gradients, but the aggregate must stay
   * inside `(-t/2, t/2)`.
   */
  scaleFactor?: number
  /** Committee size enum value. */
  committeeSize?: number
  /**
   * Input window length in seconds, measured from request time. Clients cannot submit
   * until the DKG completes, so this must outlast committee formation plus the time
   * every client needs to prove — but it is only a deadline: a full round aggregates
   * immediately without waiting for it.
   */
  duration?: number
  /** Use the mock compute provider (local devnet). */
  mockComputeProvider?: boolean
  /** How long to wait for each lifecycle event, in milliseconds. */
  timeoutMs?: number
  /** SGD learning rate applied to the aggregate. */
  learningRate?: number
}

export interface ActiveRound {
  e3Id: bigint
  publicKey: Uint8Array
  numClients: number
  modelSize: number
  scaleFactor: number
  paramSet: ParamSetId
}

export interface RoundResult {
  e3Id: bigint
  aggregatedGradients: Float32Array
  newWeights: Float32Array
}

// Committee formation runs sortition and then a full DKG with real Noir proofs. On an
// idle laptop that is ~5 minutes, but the fold proofs are CPU-bound and five nodes
// prove concurrently — under load (a dev server, another round in flight) it can take
// three times that. Budget generously; a round that is still proving looks identical
// to one that is stuck.
const DEFAULT_TIMEOUT_MS = 1_800_000
// This single number sets both ends of a round, and the two pull against each other.
//
// The window is measured from *request* time, not from when the committee key lands, so
// it has to cover the DKG (6-15 minutes, with no on-chain signal while it runs) plus one
// proof per client (~90s each, slower under load). A client that misses it cannot submit
// at all, and the round dies with no aggregate.
//
// It is also a floor on latency: Interfold rejects the ciphertext output until the window
// has closed, so the round cannot complete any sooner however fast the clients are. The
// aggregation is off the critical path -- the server sums as soon as the last gradient
// lands and holds the publish -- but the wait itself is unavoidable.
//
// 900s is what has been observed to work end to end. Shortening it is the obvious way to
// speed up a demo and the obvious way to break one; measure the DKG on the target machine
// first. Override with INPUT_WINDOW_SECONDS.
const DEFAULT_INPUT_WINDOW_SECONDS = Number(process.env.INPUT_WINDOW_SECONDS ?? 900)

/**
 * Encode the round configuration for `FLAggregator.validate`.
 *
 * This goes in `customParams`, not `e3ProgramParams` — the latter carries the BFV
 * parameters Interfold chose and is only hashed into the RISC Zero journal.
 */
export function encodeRoundParams(options: {
  numClients: number
  modelSize: number
  scaleFactor: number
  paramSet: ParamSetId
}): `0x${string}` {
  return encodeAbiParameters(
    [{ type: 'uint32' }, { type: 'uint32' }, { type: 'uint32' }, { type: 'uint8' }],
    [options.numClients, options.modelSize, options.scaleFactor, options.paramSet],
  )
}

/**
 * Pick the round's scale factor and validate it against the preset.
 *
 * Exposed separately so a caller can show the resulting gradient precision (`1/S`)
 * before committing to a round.
 */
export function resolveScaleFactor(paramSet: ParamSetId, numClients: number, scaleFactor?: number): number {
  const preset = getPreset(paramSet)

  const resolved = scaleFactor ?? maxScaleFactor(preset.plaintextModulus, numClients)
  if (resolved === null) {
    throw new Error(
      `preset ${preset.name} (t=${preset.plaintextModulus}) cannot represent ${numClients} clients; ` +
        'reduce the round size or use SecureThreshold8192',
    )
  }

  validateOverflowInvariant(preset.plaintextModulus, numClients, quantizeBound(resolved))

  return resolved
}

/**
 * Request an E3 and wait until the committee has published its threshold public key.
 *
 * Clients can encrypt as soon as this resolves; the returned round parameters are
 * exactly what they must encode against.
 */
export async function startRound(sdk: InterfoldSDK, options: RoundOptions): Promise<ActiveRound> {
  const paramSet = options.paramSet ?? ParamSet.InsecureThreshold512
  const preset = await assertPresetMatchesRuntime(paramSet)

  if (options.modelSize > preset.degree) {
    throw new Error(
      `model has ${options.modelSize} parameters but preset ${preset.name} provides ${preset.degree} slots; ` +
        'WEFT v1 is single-ciphertext',
    )
  }

  const scaleFactor = resolveScaleFactor(paramSet, options.numClients, options.scaleFactor)
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS

  const requestParams = {
    committeeSize: options.committeeSize ?? 0,
    inputWindow: await calculateInputWindow(sdk.getPublicClient(), options.duration ?? DEFAULT_INPUT_WINDOW_SECONDS),
    e3Program: options.aggregatorAddress,
    paramSet,
    computeProviderParams: encodeComputeProviderParams(DEFAULT_COMPUTE_PROVIDER_PARAMS, options.mockComputeProvider ?? false),
    customParams: encodeRoundParams({
      numClients: options.numClients,
      modelSize: options.modelSize,
      scaleFactor,
      paramSet,
    }),
  }

  // Interfold charges the requester; approve the quoted fee before requesting. The
  // approval must be mined first, or `request` reverts with ERC20InsufficientAllowance.
  const quote = await sdk.getE3Quote(requestParams)
  await sdk.waitForTransaction(await sdk.approveFeeToken(quote))

  const requested = await waitForEvent(
    sdk,
    InterfoldEventType.E3_REQUESTED,
    async () => {
      await sdk.requestE3(requestParams)
    },
    timeoutMs,
  )
  const e3Id = requested.data.e3Id

  // Committee formation runs sortition, then a DKG; the public key arrives with
  // CommitteePublished.
  const published = await waitForEvent(sdk, RegistryEventType.COMMITTEE_PUBLISHED, undefined, timeoutMs, (event) =>
    'e3Id' in event.data ? event.data.e3Id === e3Id : false,
  )

  return {
    e3Id,
    publicKey: hexToBytes(published.data.publicKey as `0x${string}`),
    numClients: options.numClients,
    modelSize: options.modelSize,
    scaleFactor,
    paramSet,
  }
}

/**
 * Wait for the committee's threshold decryption of the aggregate and apply the SGD step.
 *
 * The plaintext output holds the sum of the clients' quantized gradients; the `1/n`
 * FedAvg scalar is applied here, in plaintext, because BFV has no fractional plaintext
 * inverse.
 */
export async function finishRound(
  sdk: InterfoldSDK,
  round: ActiveRound,
  globalWeights: Float32Array,
  options: { timeoutMs?: number; learningRate?: number } = {},
): Promise<RoundResult> {
  if (globalWeights.length !== round.modelSize) {
    throw new Error(`round was configured for ${round.modelSize} parameters, got ${globalWeights.length} weights`)
  }

  const preset = getPreset(round.paramSet)

  const event = await waitForEvent(
    sdk,
    InterfoldEventType.PLAINTEXT_OUTPUT_PUBLISHED,
    undefined,
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    (candidate) => ('e3Id' in candidate.data ? candidate.data.e3Id === round.e3Id : false),
  )

  const coefficients = decodePlaintextVector(event.data.plaintextOutput as string)
  const aggregatedGradients = decodeAggregates(coefficients, round.modelSize, round.numClients, round.scaleFactor, preset.plaintextModulus)

  return {
    e3Id: round.e3Id,
    aggregatedGradients,
    newWeights: applyGradientUpdate(globalWeights, aggregatedGradients, options.learningRate),
  }
}

async function waitForEvent<T extends AllEventTypes>(
  sdk: InterfoldSDK,
  type: T,
  trigger?: () => Promise<void>,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  matches: (event: InterfoldEvent<T>) => boolean = () => true,
): Promise<InterfoldEvent<T>> {
  return new Promise((resolve, reject) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const handler = (event: InterfoldEvent<T>) => {
      if (settled || !matches(event)) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      sdk.off(type, handler)
      resolve(event)
    }

    const fail = (error: unknown) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      sdk.off(type, handler)
      reject(error)
    }

    // onInterfoldEvent registers `handler` itself, so `off` can remove it later
    // (`once` wraps it in a closure we would not be able to unregister).
    sdk.onInterfoldEvent(type, handler).catch(fail)

    timer = setTimeout(() => fail(new Error(`Timed out waiting for ${type} after ${timeoutMs}ms`)), timeoutMs)

    if (trigger) trigger().catch(fail)
  })
}
