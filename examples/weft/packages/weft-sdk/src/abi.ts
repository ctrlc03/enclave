// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * The slice of `FLAggregator` the client, server and scripts use.
 *
 * Kept hand-written so the SDK does not depend on the contracts package's generated
 * types; `packages/weft-contracts/tests` covers the contract itself.
 */
export const FL_AGGREGATOR_ABI = [
  {
    type: 'function',
    name: 'publishInput',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'e3Id', type: 'uint256' },
      { name: 'data', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'inputCounts',
    stateMutability: 'view',
    inputs: [{ name: 'e3Id', type: 'uint256' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'inputRoot',
    stateMutability: 'view',
    inputs: [{ name: 'e3Id', type: 'uint256' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    // `InputPublished` does not carry the sender, so this is how a caller learns
    // whether a given address has already submitted for a round.
    type: 'function',
    name: 'submitted',
    stateMutability: 'view',
    inputs: [
      { name: 'e3Id', type: 'uint256' },
      { name: 'client', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'maxScaleFactor',
    stateMutability: 'pure',
    inputs: [
      { name: 'paramSet', type: 'uint8' },
      { name: 'numClients', type: 'uint32' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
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
  {
    type: 'event',
    name: 'InputPublished',
    inputs: [
      { name: 'e3Id', type: 'uint256', indexed: true },
      { name: 'data', type: 'bytes', indexed: false },
      { name: 'index', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'RoundConfigured',
    inputs: [
      { name: 'e3Id', type: 'uint256', indexed: true },
      { name: 'numClients', type: 'uint32', indexed: false },
      { name: 'modelSize', type: 'uint32', indexed: false },
      { name: 'scaleFactor', type: 'uint32', indexed: false },
    ],
  },
] as const
