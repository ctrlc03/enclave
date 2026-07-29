// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React, { useEffect, useState } from 'react'

import { E3Stage } from '@/lib/e3'
import type { RoundState } from '@/hooks/useRound'

/**
 * The input window, counted down.
 *
 * It is worth the screen space because the window governs both ends of a round and
 * neither is obvious from anything else on the page:
 *
 *   - a hospital that misses it cannot submit at all, and
 *   - Interfold refuses the aggregate until the window has *closed*, so the round sits
 *     visibly idle after the last gradient lands. Without this line that pause reads as
 *     a hang.
 *
 * The window is measured from when the round was requested, so most of it is spent
 * waiting on the DKG.
 */
const RoundDeadline: React.FC<{ round: RoundState }> = ({ round }) => {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))

  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000)
    return () => clearInterval(timer)
  }, [])

  const { inputWindow, config, stage, inputCount } = round

  // Nothing to count down before a round exists or after the plaintext is out.
  if (!inputWindow || round.e3Id === null) return null
  if (stage === E3Stage.None || stage === E3Stage.Failed || stage === E3Stage.Complete) return null

  const remaining = Number(inputWindow[1]) - now
  const allIn = config !== null && inputCount >= config.numClients

  let label: string
  let detail: string

  if (remaining <= 0) {
    label = 'Input window closed'
    detail = allIn ? 'The aggregate can now be published.' : 'No further gradients can be submitted.'
  } else if (allIn) {
    label = `Aggregate publishes in ${formatDuration(remaining)}`
    detail = 'All gradients are in and summed. Interfold accepts the result once the window closes.'
  } else {
    label = `Input window closes in ${formatDuration(remaining)}`
    detail =
      stage === E3Stage.KeyPublished
        ? `${inputCount}/${config?.numClients ?? '?'} submitted. A hospital that misses this cannot take part.`
        : 'Key generation is running; the window is already counting down.'
  }

  return (
    <div className='between wrap' style={{ gap: 8 }}>
      <span className='kicker'>{detail}</span>
      <span className='mono' style={{ fontSize: 12, color: remaining <= 0 ? 'var(--ink-soft)' : 'var(--ink)' }}>
        {label}
      </span>
    </div>
  )
}

function formatDuration(seconds: number): string {
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return `${minutes}:${String(rest).padStart(2, '0')}`
}

export default RoundDeadline
