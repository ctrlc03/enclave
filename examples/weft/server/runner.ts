// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { getProgramRunnerConfig } from './utils'

/**
 * Hand a round's ciphertexts to the secure process.
 *
 * Returns as soon as the process accepts the job — aggregation and proving happen
 * asynchronously, and the result arrives on the callback URL.
 */
export async function callSecureProcess(e3Id: bigint, params: string, ciphertexts: Array<[string, number]>): Promise<void> {
  const { PROGRAM_RUNNER_URL, CALLBACK_URL } = getProgramRunnerConfig()

  const response = await fetch(`${PROGRAM_RUNNER_URL}/run_compute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      e3_id: Number(e3Id),
      params,
      ciphertext_inputs: ciphertexts,
      callback_url: CALLBACK_URL,
    }),
  })

  if (!response.ok) {
    throw new Error(`secure process rejected E3 ${e3Id}: ${response.status} ${response.statusText}`)
  }

  await response.json()
}
