// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * Submit one hospital's gradients to a live round, with a real input-validity proof.
 *
 * This is the headless twin of what the browser does: encrypt, prove, publish. It is
 * also the only end-to-end check that the proof a client generates is accepted by the
 * verifier actually deployed on chain — the contract tests use a fixture, and the SDK
 * tests never touch a chain.
 *
 * Usage: HOSPITAL=0 pnpm submit
 */

import { encryptGradients, getPreset, submitGradients, ParamSet } from '@weft-e3/sdk'
import { createPublicClient, createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

import { loadContracts, weftChain } from './lib/env'

/** Anvil accounts 6-8; 1-5 are the ciphernodes and 0 pays for rounds. */
const HOSPITAL_KEYS = [
  '0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e',
  '0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356',
  '0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97',
] as const

const REGISTRY_EVENT = {
  type: 'event',
  name: 'CommitteePublished',
  inputs: [
    { name: 'e3Id', type: 'uint256', indexed: true },
    { name: 'nodes', type: 'address[]', indexed: false },
    { name: 'publicKey', type: 'bytes', indexed: false },
    { name: 'pkCommitment', type: 'bytes32', indexed: false },
    { name: 'proof', type: 'bytes', indexed: false },
  ],
} as const

const FL_ABI = [
  {
    type: 'function',
    name: 'rounds',
    stateMutability: 'view',
    inputs: [{ name: 'e3Id', type: 'uint256' }],
    outputs: [
      { name: 'numClients', type: 'uint32' },
      { name: 'modelSize', type: 'uint32' },
      { name: 'scaleFactor', type: 'uint32' },
      { name: 'paramSet', type: 'uint8' },
    ],
  },
] as const

function syntheticGradients(seed: number, size: number): Float32Array {
  const gradients = new Float32Array(size)
  for (let index = 0; index < size; index++) {
    gradients[index] = Math.sin(seed * 7.13 + index * 1.37) * 0.5
  }
  return gradients
}

async function main() {
  const contracts = loadContracts()
  const chain = weftChain()
  const rpcUrl = process.env.RPC_URL ?? 'http://localhost:8545'
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl) })

  const index = Number(process.env.HOSPITAL ?? 0)
  const account = privateKeyToAccount(HOSPITAL_KEYS[index])
  const walletClient = createWalletClient({ account, chain, transport: http(rpcUrl) })

  // Track the newest round the committee has keyed.
  const logs = await publicClient.getLogs({
    address: contracts.ciphernodeRegistry,
    event: REGISTRY_EVENT,
    fromBlock: 0n,
    toBlock: 'latest',
  })
  const latest = logs.at(-1)
  if (!latest) throw new Error('no committee has published a key yet')

  const e3Id = latest.args.e3Id as bigint
  const publicKeyHex = (latest.args.publicKey as `0x${string}`).slice(2)
  const publicKey = Uint8Array.from(publicKeyHex.match(/.{2}/g)!.map((byte) => parseInt(byte, 16)))

  const config = (await publicClient.readContract({
    address: contracts.e3Program,
    abi: FL_ABI,
    functionName: 'rounds',
    args: [e3Id],
  })) as readonly [number, number, number, number]

  if (Number(config[0]) === 0) {
    throw new Error(`E3 ${e3Id} is not configured on the FLAggregator at ${contracts.e3Program}`)
  }

  const round = {
    e3Id,
    numClients: Number(config[0]),
    modelSize: Number(config[1]),
    scaleFactor: Number(config[2]),
    paramSet: Number(config[3]) as typeof ParamSet.InsecureThreshold512,
  }

  const preset = getPreset(round.paramSet)
  console.log(`Round ${e3Id} on ${preset.name}: ${round.numClients} clients, ${round.modelSize} params, S=${round.scaleFactor}`)
  console.log(`Submitting as ${account.address}`)

  const gradients = syntheticGradients(index + 1, round.modelSize)

  const started = Date.now()
  const submission = await encryptGradients(gradients, publicKey, round, (stage) =>
    console.log(`  ${stage}… (${((Date.now() - started) / 1000).toFixed(0)}s)`),
  )
  console.log(`Encrypted + proved in ${((Date.now() - started) / 1000).toFixed(1)}s`)
  console.log(`  ciphertext ${submission.ciphertext.length} bytes, proof ${submission.proof.length} bytes`)

  const hash = await submitGradients(walletClient, e3Id, submission, contracts.e3Program, account.address)
  const receipt = await publicClient.waitForTransactionReceipt({ hash })

  console.log(`\npublishInput ${receipt.status} — gas ${receipt.gasUsed}`)
  if (receipt.status !== 'success') throw new Error('publishInput reverted')
}

await main()
