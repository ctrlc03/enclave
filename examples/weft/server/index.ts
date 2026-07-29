// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * WEFT coordination server.
 *
 * Nothing in the browser can drive an E3 to completion: publishing the ciphertext
 * output needs an operator key, and the secure process calls back over HTTP to an
 * address a page cannot offer. So this piece is always-on and server-side.
 *
 * Its whole job, per round:
 *   1. notice the committee has published a key,
 *   2. wait until every client has submitted (or the input window closes),
 *   3. read the published ciphertexts off chain,
 *   4. hand them to the secure process,
 *   5. publish the ciphertext output when the process calls back.
 *
 * The committee then threshold-decrypts and Interfold publishes the plaintext.
 *
 * Ported from `templates/default/server`. It keeps almost no state: inputs and params
 * are read from chain on demand, so a restart mid-round loses nothing but the pending
 * timer.
 */

import express, { type Request, type Response } from 'express'

import { InterfoldSDK } from '@interfold/sdk'
import { RegistryEventType } from '@interfold/sdk/events'
import type { CommitteePublishedData } from '@interfold/sdk/events'
import { FL_AGGREGATOR_ABI } from '@weft-e3/sdk'

import { callSecureProcess } from './runner'
import { getCheckedEnvVars } from './utils'
import { weftChain } from '../scripts/lib/env'

let sdkInstance: InterfoldSDK | null = null

async function getSdk(): Promise<InterfoldSDK> {
  if (sdkInstance) return sdkInstance

  const env = getCheckedEnvVars()

  sdkInstance = InterfoldSDK.create({
    rpcUrl: env.RPC_URL,
    privateKey: env.PRIVATE_KEY as `0x${string}`,
    contracts: {
      interfold: env.INTERFOLD_ADDRESS as `0x${string}`,
      ciphernodeRegistry: env.REGISTRY_ADDRESS as `0x${string}`,
      feeToken: env.FEE_TOKEN_ADDRESS as `0x${string}`,
    },
    chain: weftChain(),
    thresholdBfvParamsPresetName: 'INSECURE_THRESHOLD_512',
  })

  return sdkInstance
}

// The only state kept, and only for idempotency: rounds already scheduled (a repeated
// CommitteePublished must not double-schedule) and rounds already handed to the secure
// process (a run must not be sent twice).
const scheduled = new Set<string>()
const inFlight = new Set<string>()

/** Read a round's params and published ciphertexts, then run the secure process. */
async function runRound(e3Id: bigint): Promise<void> {
  const key = e3Id.toString()
  if (inFlight.has(key)) {
    console.log(`E3 ${e3Id} already running, skipping`)
    return
  }

  const sdk = await getSdk()
  const publicClient = sdk.getPublicClient()
  const env = getCheckedEnvVars()

  const e3 = await sdk.getE3(e3Id)

  // The BFV parameters the guest needs are stored per preset on Interfold, not on the
  // E3 itself.
  const params = (await publicClient.readContract({
    address: env.INTERFOLD_ADDRESS as `0x${string}`,
    abi: [
      {
        name: 'paramSetRegistry',
        type: 'function',
        stateMutability: 'view',
        inputs: [{ name: '', type: 'uint8' }],
        outputs: [{ name: '', type: 'bytes' }],
      },
    ] as const,
    functionName: 'paramSetRegistry',
    args: [e3.paramSet],
  })) as string

  // One-shot log query rather than a long-lived listener: the inputs are already on
  // chain, and re-reading them makes the server restartable mid-round.
  const logs = await publicClient.getContractEvents({
    address: env.E3_PROGRAM_ADDRESS as `0x${string}`,
    abi: FL_AGGREGATOR_ABI,
    eventName: 'InputPublished',
    args: { e3Id },
    fromBlock: 0n,
  })

  const ciphertexts: Array<[string, number]> = logs.map((log) => {
    const args = log.args as { data: string; index: bigint }
    return [args.data, Number(args.index)]
  })

  console.log(`E3 ${e3Id}: ${ciphertexts.length} gradient(s) published`)

  // A round of one would decrypt to that client's own gradients, so there is nothing
  // worth aggregating.
  if (ciphertexts.length <= 1) {
    console.log(`E3 ${e3Id}: not enough inputs to aggregate, skipping`)
    return
  }

  try {
    inFlight.add(key)
    await callSecureProcess(e3Id, params, ciphertexts)
    console.log(`E3 ${e3Id}: handed to the secure process, awaiting callback`)
  } catch (error) {
    // Leave it retryable.
    inFlight.delete(key)
    throw error
  }
}

/**
 * Aggregate a round as soon as it is ready.
 *
 * The input window is a deadline, not a schedule. WEFT pins `numClients` in the round
 * config and `FLAggregator.publishInput` rejects the `numClients + 1`th submission, so
 * once that many gradients are in the input set is *closed*, not merely likely to be
 * closed -- no later input can change the Merkle root the aggregate is computed over.
 * That makes it safe to start the homomorphic sum immediately, which turns minutes of
 * dead time into seconds. The window close is kept as the fallback, for the round where
 * a client never shows up.
 *
 * Computing early is safe; *publishing* early is not. Interfold rejects a ciphertext
 * output until the input window has closed -- see `publishAfterInputWindow`.
 */
async function onCommitteePublished(event: { data: CommitteePublishedData }) {
  const e3Id = event.data.e3Id
  const key = e3Id.toString()

  if (scheduled.has(key)) return
  scheduled.add(key)

  const sdk = await getSdk()
  const publicClient = sdk.getPublicClient()
  const env = getCheckedEnvVars()

  const e3 = await sdk.getE3(e3Id)
  const closesAt = e3.inputWindow[1]
  const now = (await publicClient.getBlock()).timestamp
  const waitSeconds = closesAt > now ? Number(closesAt - now) : 0

  const config = (await publicClient.readContract({
    address: env.E3_PROGRAM_ADDRESS as `0x${string}`,
    abi: FL_AGGREGATOR_ABI,
    functionName: 'rounds',
    args: [e3Id],
  })) as readonly [number, number, number, number]
  const expected = Number(config[0])

  let started = false
  let unwatch: (() => void) | undefined

  const run = (reason: string) => {
    if (started) return
    started = true
    clearTimeout(deadline)
    unwatch?.()
    console.log(`E3 ${e3Id}: aggregating (${reason})`)
    runRound(e3Id).catch((error) => console.error(`E3 ${e3Id} failed:`, error))
  }

  const deadline = setTimeout(() => run('input window closed'), Math.max(waitSeconds, 0) * 1000)

  // Fires as each gradient lands, so a full round aggregates at once.
  unwatch = publicClient.watchContractEvent({
    address: env.E3_PROGRAM_ADDRESS as `0x${string}`,
    abi: FL_AGGREGATOR_ABI,
    eventName: 'InputPublished',
    args: { e3Id },
    onLogs: () => {
      void publicClient
        .readContract({
          address: env.E3_PROGRAM_ADDRESS as `0x${string}`,
          abi: FL_AGGREGATOR_ABI,
          functionName: 'inputCounts',
          args: [e3Id],
        })
        .then((count) => {
          const received = Number(count as bigint)
          console.log(`E3 ${e3Id}: ${received}/${expected} gradients received`)
          if (expected > 0 && received >= expected) run('all clients submitted')
        })
        .catch((error) => console.error(`E3 ${e3Id}: could not read input count:`, error))
    },
  })

  console.log(`E3 ${e3Id}: committee key published, expecting ${expected} client(s); window closes in ${waitSeconds}s`)

  if (waitSeconds <= 0) run('input window already closed')
}

function isHex(value: unknown): value is `0x${string}` {
  return typeof value === 'string' && /^0x[a-fA-F0-9]*$/.test(value)
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Publish the aggregate, waiting for the input window to close first.
 *
 * `InterfoldPricing.validatePublishCiphertext` reverts with `InputDeadlineNotReached`
 * while `block.timestamp < e3.inputWindow[1]`. That guard is generic: Interfold cannot
 * know a program has a fixed participant count, so for an ordinary E3 -- one that takes
 * however many inputs arrive before the deadline -- letting a compute provider publish
 * early would let it censor every input that had not landed yet.
 *
 * WEFT is not exposed to that (the round caps at `numClients` and the sum is already
 * over the final input set), but the protocol still enforces it, so the aggregate has to
 * sit until the window closes. Only the publish waits -- the FHE work has already run
 * during the window.
 */
async function publishAfterInputWindow(
  e3Id: bigint,
  ciphertext: `0x${string}`,
  commitment: `0x${string}`,
  proof: `0x${string}`,
): Promise<void> {
  const sdk = await getSdk()
  const e3 = await sdk.getE3(e3Id)
  const closesAt = e3.inputWindow[1]
  const now = (await sdk.getPublicClient().getBlock()).timestamp

  if (closesAt > now) {
    const waitSeconds = Number(closesAt - now) + 2
    console.log(`E3 ${e3Id}: aggregate ready; holding ${waitSeconds}s until the input window closes`)
    await sleep(waitSeconds * 1000)
  }

  // The wait is wall-clock but the guard is on block time, so the first attempt can
  // still land a second early on a chain whose clock has drifted.
  let lastError: unknown
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await sdk.publishCiphertextOutput(e3Id, ciphertext, commitment, proof)
      inFlight.delete(String(e3Id))
      console.log(`E3 ${e3Id}: ciphertext published — committee will now decrypt`)
      return
    } catch (error) {
      lastError = error
      console.warn(`E3 ${e3Id}: publish attempt ${attempt + 1} failed, retrying in 5s`)
      await sleep(5000)
    }
  }

  // Leave it in flight: the round is stuck and needs an operator, and clearing the flag
  // would only let a duplicate run start.
  console.error(`E3 ${e3Id}: could not publish the aggregate:`, lastError)
}

/** The secure process calls back here with the aggregated ciphertext and its proof. */
async function onSecureProcessCallback(req: Request, res: Response) {
  try {
    const { e3_id, ciphertext, ciphertext_commitment, proof } = req.body

    if (e3_id === undefined || !isHex(ciphertext) || !isHex(ciphertext_commitment) || !isHex(proof)) {
      res.status(400).json({ error: 'expected e3_id plus hex ciphertext, ciphertext_commitment and proof' })
      return
    }

    // Answer now and publish in the background: the publish can block for the rest of
    // the input window, which is far longer than the secure process will wait on a
    // response.
    // 200 rather than 202: the dev-mode program server checks for a plain success.
    res.json({ status: 'accepted', e3_id })

    void publishAfterInputWindow(BigInt(e3_id), ciphertext, ciphertext_commitment, proof)
  } catch (error) {
    console.error('callback failed:', error)
    if (!res.headersSent) res.status(500).json({ error: 'internal error' })
  }
}

const app = express()
app.use(express.json({ limit: '50mb' }))
app.post('/', onSecureProcessCallback)

async function start() {
  const sdk = await getSdk()

  // Only CommitteePublished is subscribed to; inputs are read on demand at run time.
  await sdk.onInterfoldEvent(RegistryEventType.COMMITTEE_PUBLISHED, onCommitteePublished)

  const port = process.env.PORT ? Number(process.env.PORT) : 8080
  app.listen(port, '0.0.0.0', () => {
    console.log(`WEFT coordination server listening on ${port}`)
  })
}

start().catch((error) => {
  console.error('failed to start:', error)
  process.exit(1)
})
