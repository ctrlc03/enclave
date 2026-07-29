// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { getThresholdBfvParamsSet } from '@interfold/sdk'
import type { ThresholdBfvParamsPresetName } from '@interfold/sdk'

/** BFV parameter sets, as accepted by `IInterfold.E3RequestParams.paramSet`. */
export const ParamSet = {
  InsecureThreshold512: 0,
  SecureThreshold8192: 1,
} as const

export type ParamSetId = (typeof ParamSet)[keyof typeof ParamSet]

export interface Preset {
  /** Preset name understood by the Interfold SDK's WASM crypto. */
  name: ThresholdBfvParamsPresetName
  /** Ring degree — one gradient per coefficient, so also the maximum model size. */
  degree: number
  /** Plaintext modulus `t`; the aggregate must stay inside `(-t/2, t/2)`. */
  plaintextModulus: bigint
  /** `center_t(q mod t)`; needed to recover gradients from `k1` when proving. */
  qModTCentered: bigint
  /** Whether the preset is safe for anything but local development. */
  secure: boolean
}

/**
 * Mirrors the threshold submodules of `crates/fhe-params/src/constants.rs`.
 *
 * These values are properties of the compiled circuits, not free parameters — a round
 * is sized against them. `assertPresetMatchesRuntime` checks this table against the
 * SDK's WASM at runtime so a preset change upstream fails loudly instead of silently
 * corrupting the aggregate.
 */
export const PRESETS: Record<ParamSetId, Preset> = {
  [ParamSet.InsecureThreshold512]: {
    name: 'INSECURE_THRESHOLD_512',
    degree: 512,
    plaintextModulus: 100n,
    qModTCentered: -7n,
    secure: false,
  },
  [ParamSet.SecureThreshold8192]: {
    name: 'SECURE_THRESHOLD_8192',
    degree: 8192,
    plaintextModulus: 1_000_000n,
    qModTCentered: 418_497n,
    secure: true,
  },
}

export function getPreset(paramSet: ParamSetId): Preset {
  const preset = PRESETS[paramSet]
  if (!preset) {
    throw new Error(`Unsupported paramSet ${paramSet}`)
  }
  return preset
}

/** Verify the local preset table still agrees with the Interfold SDK. */
export async function assertPresetMatchesRuntime(paramSet: ParamSetId): Promise<Preset> {
  const preset = getPreset(paramSet)
  const runtime = await getThresholdBfvParamsSet(preset.name)

  if (runtime.degree !== preset.degree || runtime.plaintextModulus !== preset.plaintextModulus) {
    throw new Error(
      `Preset ${preset.name} changed upstream: WEFT expects degree=${preset.degree}, t=${preset.plaintextModulus}, ` +
        `Interfold reports degree=${runtime.degree}, t=${runtime.plaintextModulus}. ` +
        'Re-derive the round parameters (see packages/weft-sdk/src/params.ts).',
    )
  }

  return preset
}
