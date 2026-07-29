// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/** Mirrors `IInterfold.E3Stage`. */
export enum E3Stage {
  None = 0,
  Requested = 1,
  CommitteeFinalized = 2,
  KeyPublished = 3,
  CiphertextReady = 4,
  Complete = 5,
  Failed = 6,
}

export const STAGE_LABELS: Record<E3Stage, string> = {
  [E3Stage.None]: 'No round',
  [E3Stage.Requested]: 'Requested',
  [E3Stage.CommitteeFinalized]: 'Committee formed',
  [E3Stage.KeyPublished]: 'Key published',
  [E3Stage.CiphertextReady]: 'Ciphertext ready',
  [E3Stage.Complete]: 'Complete',
  [E3Stage.Failed]: 'Failed',
}

/** Mirrors `IInterfold.E3RequestParams`. */
const E3_REQUEST_PARAMS = {
  type: 'tuple',
  components: [
    { name: 'committeeSize', type: 'uint8' },
    { name: 'inputWindow', type: 'uint256[2]' },
    { name: 'e3Program', type: 'address' },
    { name: 'paramSet', type: 'uint8' },
    { name: 'computeProviderParams', type: 'bytes' },
    { name: 'customParams', type: 'bytes' },
  ],
} as const

/** The slice of the Interfold contract the client uses. */
export const INTERFOLD_ABI = [
  {
    type: 'function',
    name: 'getE3Stage',
    stateMutability: 'view',
    inputs: [{ name: 'e3Id', type: 'uint256' }],
    outputs: [{ name: 'stage', type: 'uint8' }],
  },
  {
    type: 'function',
    name: 'getE3',
    stateMutability: 'view',
    inputs: [{ name: 'e3Id', type: 'uint256' }],
    outputs: [
      {
        type: 'tuple',
        components: [
          { name: 'seed', type: 'uint256' },
          { name: 'committeeSize', type: 'uint8' },
          { name: 'requestBlock', type: 'uint256' },
          { name: 'inputWindow', type: 'uint256[2]' },
          { name: 'encryptionSchemeId', type: 'bytes32' },
          { name: 'e3Program', type: 'address' },
          { name: 'paramSet', type: 'uint8' },
          { name: 'customParams', type: 'bytes' },
          { name: 'decryptionVerifier', type: 'address' },
          { name: 'pkVerifier', type: 'address' },
          { name: 'committeePublicKey', type: 'bytes32' },
          { name: 'ciphertextOutput', type: 'bytes32' },
          { name: 'plaintextOutput', type: 'bytes' },
          { name: 'requester', type: 'address' },
          { name: 'ciphertextCommitment', type: 'bytes32' },
        ],
      },
    ],
  },
  {
    type: 'function',
    name: 'nexte3Id',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'getE3Quote',
    stateMutability: 'view',
    inputs: [{ ...E3_REQUEST_PARAMS, name: 'e3Params' }],
    outputs: [{ name: 'fee', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'request',
    stateMutability: 'nonpayable',
    inputs: [{ ...E3_REQUEST_PARAMS, name: 'requestParams' }],
    outputs: [{ name: 'e3Id', type: 'uint256' }],
  },
] as const

/**
 * Just enough ERC-20 to quote, approve and pay the E3 fee.
 *
 * `allowance` and `balanceOf` are here so the fee can be checked *before* anything is
 * signed: `approve` succeeds regardless of balance, so without a read the first sign of
 * an empty wallet is the `request` transaction reverting.
 */
export const ERC20_ABI = [
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'value', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
  {
    type: 'function',
    name: 'symbol',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
] as const

/** Mirrors `ICiphernodeRegistry.CommitteePublished`, which carries the BFV public key. */
export const REGISTRY_ABI = [
  {
    type: 'event',
    name: 'CommitteePublished',
    inputs: [
      { name: 'e3Id', type: 'uint256', indexed: true },
      { name: 'nodes', type: 'address[]', indexed: false },
      { name: 'publicKey', type: 'bytes', indexed: false },
      { name: 'pkCommitment', type: 'bytes32', indexed: false },
      { name: 'proof', type: 'bytes', indexed: false },
    ],
  },
] as const

export interface RoundConfig {
  numClients: number
  modelSize: number
  scaleFactor: number
  paramSet: number
}
