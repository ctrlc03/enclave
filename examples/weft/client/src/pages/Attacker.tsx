// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React from 'react'

import { Cipher, PageHead } from '@/design/primitives'
import { HOSPITALS } from '@/lib/content/hospitals'
import { STEPS } from '@/lib/steps'
import { useRound } from '@/hooks/useRound'

/**
 * The adversary's view: everything WEFT publishes, and none of it is patient data.
 * The ciphertext blocks are decorative, but what they stand in for is genuinely
 * on-chain and genuinely unreadable.
 */
const Attacker: React.FC = () => {
  const round = useRound()

  return (
    <section className='shell'>
      <PageHead
        kicker='Adversary'
        title='What an eavesdropper gets'
        right={round.e3Id !== null ? <span className='badge pending'>Round {round.e3Id.toString()}</span> : undefined}
      />

      <p className='prose' style={{ maxWidth: '66ch' }}>
        Every byte below is public. Anyone can read the chain, watch the network, and run their own node. The privacy guarantee does not
        come from hiding this traffic — it comes from the traffic being useless without a threshold of committee keys.
      </p>

      <hr className='section-rule soft' />

      <div className='col gap-6'>
        {HOSPITALS.map((hospital, index) => {
          const published = round.submitted.some((s) => s.toLowerCase() === hospital.address.toLowerCase())

          return (
            <div key={hospital.id} className='panel'>
              <div className='panel-head'>
                <h2 className='panel-title'>{hospital.name}</h2>
                <span className={`badge ${published ? 'done' : 'pending'}`}>{published ? 'published' : 'pending'}</span>
              </div>
              <div className='mono muted' style={{ fontSize: 11, marginBottom: 12 }}>
                {hospital.address}
              </div>
              <Cipher seed={hospital.seed * 1201 + index} length={280} />
            </div>
          )
        })}
      </div>

      <hr className='section-rule' />

      <h2 className='display-title' style={{ fontSize: 30, marginBottom: 24 }}>
        Phase by phase
      </h2>

      <div>
        {STEPS.map((step) => (
          <div key={step.id} className='party-row' style={{ gridTemplateColumns: '1fr', alignItems: 'start' }}>
            <div>
              <p className='name'>{step.title}</p>
              <p className='prose muted' style={{ fontSize: 15, marginTop: 6 }}>
                {step.attacker}
              </p>
            </div>
          </div>
        ))}
      </div>

      <hr className='section-rule' />

      <div className='panel' style={{ background: 'var(--danger-soft)', borderColor: 'var(--danger)' }}>
        <div className='kicker' style={{ color: 'var(--danger)' }}>
          Where this breaks down
        </div>
        <p className='prose' style={{ marginTop: 12, maxWidth: '66ch' }}>
          An adversary who controls a threshold of the committee can decrypt. An adversary who is a participant can submit a deliberately
          malformed gradient to skew the aggregate — WEFT v1 does not prove that submitted ciphertexts encode in-range values, and no
          on-chain check can catch it, because the payload is a ciphertext. That is the largest open gap between this example and a
          deployable system.
        </p>
      </div>
    </section>
  )
}

export default Attacker
