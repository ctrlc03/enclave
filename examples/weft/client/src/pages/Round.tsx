// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React, { useState } from 'react'

import RoundCard from '@/components/RoundCard'
import { Rail, Strike } from '@/design/primitives'
import { STEPS, currentStep } from '@/lib/steps'
import { useRound } from '@/hooks/useRound'

const Round: React.FC = () => {
  const round = useRound()
  const [showDetail, setShowDetail] = useState(false)

  // The explainer always describes whatever the round is doing right now.
  const step = STEPS[currentStep(round)]

  return (
    <>
      <section className='mint-slab'>
        <div className='shell'>
          <div className='serif-hero'>
            <Rail label='Private by construction' />
            <h1>
              Three hospitals train one model, and <Strike>share</Strike> <span className='ital'>nothing</span>.
            </h1>
          </div>

          <div className='hero-body-grid'>
            <div />
            <p className='lede'>
              <span className='dropcap'>E</span>ach hospital trains on its own patients, encrypts the result under a key no single party
              holds, and publishes it. A committee sums the ciphertexts without ever decrypting them, then reveals only the total.
            </p>
            <div style={{ alignSelf: 'center' }} />
          </div>

          <div style={{ marginTop: 36 }}>
            <RoundCard round={round} />
          </div>
        </div>
      </section>

      <section className='shell'>
        <div className='phase-body'>
          <Rail label={step.short} />

          <div className='col gap-6'>
            <h2>{step.title}</h2>

            <p className='prose'>{step.body}</p>

            <div>
              <button className='chip' onClick={() => setShowDetail((v) => !v)} aria-expanded={showDetail}>
                {showDetail ? 'Hide the details' : 'Show the details'}
              </button>
            </div>

            {showDetail ? <p className='prose muted'>{step.detail}</p> : null}
          </div>

          <div className='aside'>
            <div className='panel'>
              <div className='kicker'>What an eavesdropper sees</div>
              <p style={{ margin: '12px 0 0', fontSize: 14, lineHeight: 1.55, color: 'var(--ink-soft)' }}>{step.attacker}</p>
            </div>
          </div>
        </div>
      </section>
    </>
  )
}

export default Round
