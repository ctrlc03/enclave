// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/** Default SGD learning rate used by the demo round. */
export const DEFAULT_LEARNING_RATE = 0.1

/**
 * Apply one SGD step: `W_new = W_old - lr * g`.
 *
 * The `1/n` FedAvg scalar is already folded into `aggregatedGradients` by
 * `decodeAggregates`, so this is a plain gradient descent update.
 */
export function applyGradientUpdate(
  weights: Float32Array,
  aggregatedGradients: Float32Array,
  learningRate: number = DEFAULT_LEARNING_RATE,
): Float32Array {
  if (weights.length !== aggregatedGradients.length) {
    throw new Error(`weights length ${weights.length} does not match gradients length ${aggregatedGradients.length}`)
  }

  const updated = new Float32Array(weights.length)
  for (let index = 0; index < weights.length; index++) {
    updated[index] = weights[index] - learningRate * aggregatedGradients[index]
  }
  return updated
}
