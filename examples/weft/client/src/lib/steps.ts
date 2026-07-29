// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

/**
 * The round, as six steps.
 *
 * This is the single place that maps chain state to what the UI says, so the status
 * line and the explanation can never disagree.
 */

import { E3Stage } from '@/lib/e3'
import type { RoundState } from '@/hooks/useRound'

export interface Step {
  id: string
  /** Short label for the section rule. */
  short: string
  title: string
  /** One paragraph, plain english. */
  body: string
  /** The maths, for readers who want it. */
  detail: string
  /** What a network eavesdropper learns during this step. */
  attacker: string
}

export const STEPS: Step[] = [
  {
    id: 'request',
    short: 'Open',
    title: 'Open the round',
    body: 'Three hospitals want a better diabetes risk model, and none can share patient records. Anyone willing to pay the fee opens a training round, fixing how many clients take part and how precise their gradients may be.',
    detail:
      'The round pins (n, modelSize, S) on-chain in customParams. FLAggregator.validate checks the overflow invariant n·S·G < t/2 before the round can start — get that wrong and the aggregate wraps modulo t and silently decodes to the wrong sign.',
    attacker: 'The round parameters are public, as they must be. No patient data exists on-chain at any point.',
  },
  {
    id: 'committee',
    short: 'Committee',
    title: 'Committee & key generation',
    body: 'A committee of ciphernodes is picked at random. Together they generate one encryption key, but no single member ever learns the secret half of it. This is the slow part — every step is proven, which takes a few minutes.',
    detail:
      'Sortition selects the committee, which then runs a distributed key generation: each member samples a secret polynomial, distributes Shamir shares, and contributes a public key share. The shares combine into one threshold BFV key. Recovering the secret needs t+1 members, so any t colluding members learn nothing.',
    attacker: 'Public key shares and the aggregate key are visible. The key only permits encryption — it cannot decrypt anything.',
  },
  {
    id: 'encrypt',
    short: 'Encrypt',
    title: 'Train locally, encrypt before sending',
    body: 'Each hospital trains on its own records and produces a gradient — a list of small adjustments. Those numbers still leak information about patients, so they are encrypted in the browser before being published. What leaves is indistinguishable from noise.',
    detail:
      'Gradients are clamped to [-1, 1], quantized to m = round(g·S), and stored in two’s complement modulo t so negatives survive. BFV encryption gives c = (a·s + e + Δ·m, −a) with Δ = ⌊q/t⌋. Recovering m without the secret key is the RLWE problem.',
    attacker:
      'Ciphertexts are published on-chain in full public view. Without a threshold of committee keys they are computationally indistinguishable from random.',
  },
  {
    id: 'aggregate',
    short: 'Aggregate',
    title: 'Add the numbers without reading them',
    body: 'The secure process sums every hospital’s encrypted gradients without decrypting any of them. The result is a new encrypted value — the total — still unreadable to everyone, including the committee that will decrypt it.',
    detail:
      'BFV is additively homomorphic: for c₁ = (u₁, v₁) and c₂ = (u₂, v₂), c_sum = (u₁+u₂, v₁+v₂), and D(c₁ + c₂) = m₁ + m₂ (mod t). The process also proves it aggregated exactly the published inputs, checked on-chain against their Merkle root.',
    attacker: 'Arithmetic on ciphertexts yields more ciphertext. The sum is no more readable than the parts.',
  },
  {
    id: 'decrypt',
    short: 'Decrypt',
    title: 'Reveal the total, never the parts',
    body: 'The committee cooperates to decrypt — but only the summed result. Individual contributions are never decrypted by anyone, because they were never separately decryptable in the first place.',
    detail:
      'Each member computes a decryption share from the aggregate and proves it correct. A threshold of shares combines via Lagrange coefficients: M = Σ dᵢLᵢ (mod q). Note what is never computed: any individual mᵢ. The guarantee is structural, not a policy to withhold.',
    attacker: 'The aggregate becomes public — that is the point. Individual gradients stay permanently masked inside it.',
  },
  {
    id: 'update',
    short: 'Update',
    title: 'Update the shared model',
    body: 'The total is divided by the number of hospitals and the shared model is nudged in that direction. It has now learned from all three, and not one patient record moved.',
    detail:
      'W_new = W_old − η·(1/n)·Σgᵢ, decoding each coefficient as (M > t/2 ? M − t : M)/(n·S). The division happens here, in plaintext: BFV has no fractional inverse. The recovered average is within 1/S of the true mean — that quantization error is the entire accuracy cost of doing this privately.',
    attacker: 'The updated model is public. Inverting it to recover any single hospital’s contribution is not possible.',
  },
]

/** How far the round has actually got, as an index into {@link STEPS}. */
export function currentStep(round: RoundState): number {
  switch (round.stage) {
    case E3Stage.None:
      return 0
    case E3Stage.Requested:
    case E3Stage.CommitteeFinalized:
      return 1
    case E3Stage.KeyPublished:
      // Encryption and aggregation share a stage; the input count tells them apart.
      return round.config && round.inputCount >= round.config.numClients ? 3 : 2
    case E3Stage.CiphertextReady:
      return 4
    case E3Stage.Complete:
      return 5
    default:
      return 0
  }
}

/**
 * The one line that says what the round is doing.
 *
 * Deliberately specific about the DKG: it is minutes long and produces no on-chain
 * signal while it runs, so "in progress" alone reads like a hang.
 */
export function statusMessage(round: RoundState): string {
  if (round.stage === E3Stage.Failed) return 'Round failed'
  if (round.e3Id === null || round.stage === E3Stage.None) return 'No round open — start one to begin'

  switch (round.stage) {
    case E3Stage.Requested:
      return 'Selecting a committee by sortition…'
    case E3Stage.CommitteeFinalized:
      return 'Committee formed — generating the threshold key (a few minutes)…'
    case E3Stage.KeyPublished: {
      const total = round.config?.numClients ?? 0
      if (total > 0 && round.inputCount >= total) return 'All gradients received — aggregating homomorphically…'
      return `Committee key published — waiting for gradients (${round.inputCount}/${total})`
    }
    case E3Stage.CiphertextReady:
      return 'Aggregate computed — committee is threshold-decrypting…'
    case E3Stage.Complete:
      return 'Round complete — only the average was ever decrypted'
    default:
      return 'Syncing…'
  }
}
