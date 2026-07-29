// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

export {
  MAX_GRAD_ABS,
  OverflowInvariantError,
  decodeAggregate,
  decodeAggregates,
  decodeCoefficient,
  decodePlaintextVector,
  encodeCoefficient,
  encodeGradient,
  encodeGradients,
  maxScaleFactor,
  quantizeBound,
  validateOverflowInvariant,
} from './encoding'

export { PRESETS, ParamSet, assertPresetMatchesRuntime, getPreset } from './params'
export type { ParamSetId, Preset } from './params'

export { encryptGradients, submitGradients, toHex } from './client'
export type { EncryptedSubmission, RoundParams } from './client'

export { DEFAULT_LEARNING_RATE, applyGradientUpdate } from './model'

export { FL_AGGREGATOR_ABI } from './abi'

export { destroyBBApi, generateBoundsProof } from './prove'
export type { ProveOptions, ProveStage } from './prove'

export { BN254_FIELD_ORDER, center, deriveGradientWitness, fieldToSigned, modInverse, quotientBoundFor, signedToField } from './witness'
export type { GradientWitness, PlaintextParams } from './witness'
