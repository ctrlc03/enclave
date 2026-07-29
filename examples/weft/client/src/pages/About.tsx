// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React from 'react'

import { PRESETS, ParamSet } from '@weft-e3/sdk'

import { PageHead } from '@/design/primitives'

const PARAMETERS = [
  { symbol: 't', name: 'Plaintext modulus', description: 'The range a single coefficient can hold. All arithmetic is modulo t.' },
  {
    symbol: 'N',
    name: 'Polynomial degree',
    description: 'Coefficients per ciphertext — one gradient each, so also the maximum model size in v1.',
  },
  { symbol: 'S', name: 'Scale factor', description: 'Fixed-point multiplier turning float gradients into integers.' },
  { symbol: 'G', name: 'Gradient clamp', description: 'Gradients are clipped to [-G, G] before quantization. Fixed at 1.0.' },
  { symbol: 'n', name: 'Clients', description: 'Participants in the round. Every client is weighted equally.' },
]

const About: React.FC = () => (
  <section className='shell'>
    <PageHead kicker='Reference' title='How Weft works' right={<span className='kicker'>LGPL-3.0-only</span>} />

    <p className='prose' style={{ maxWidth: '66ch' }}>
      Weft maps one federated-learning round onto one E3. Clients encrypt quantized gradients under the committee’s threshold BFV key; the
      secure process sums the ciphertexts homomorphically; the committee threshold-decrypts only the sum; and the FedAvg scalar is applied
      in plaintext to update the model.
    </p>

    <hr className='section-rule' />

    <h2 className='display-title' style={{ fontSize: 30, marginBottom: 20 }}>
      Parameters
    </h2>

    <div>
      {PARAMETERS.map((parameter) => (
        <div key={parameter.symbol} className='party-row' style={{ gridTemplateColumns: '56px 1fr', alignItems: 'start' }}>
          <span className='serif accent' style={{ fontSize: 26, lineHeight: 1 }}>
            {parameter.symbol}
          </span>
          <div>
            <p className='name'>{parameter.name}</p>
            <p className='prose muted' style={{ fontSize: 15, marginTop: 4 }}>
              {parameter.description}
            </p>
          </div>
        </div>
      ))}
    </div>

    <hr className='section-rule' />

    <h2 className='display-title' style={{ fontSize: 30, marginBottom: 12 }}>
      Presets
    </h2>
    <p className='prose muted' style={{ maxWidth: '66ch', marginBottom: 20 }}>
      These are properties of the compiled circuits, not free parameters — a round is sized against them, never the other way round.
    </p>

    <div className='col gap-3'>
      {[ParamSet.InsecureThreshold512, ParamSet.SecureThreshold8192].map((id) => {
        const preset = PRESETS[id]
        return (
          <div key={preset.name} className='panel between wrap'>
            <span className='mono' style={{ fontSize: 13 }}>
              {preset.name}
            </span>
            <span className='kicker'>t = {preset.plaintextModulus.toLocaleString()}</span>
            <span className='kicker'>N = {preset.degree.toLocaleString()}</span>
            <span className={`badge ${preset.secure ? 'done' : 'pending'}`}>{preset.secure ? 'production' : 'dev only'}</span>
          </div>
        )
      })}
    </div>

    <hr className='section-rule' />

    <h2 className='display-title' style={{ fontSize: 30, marginBottom: 20 }}>
      The overflow invariant
    </h2>
    <div className='equation' style={{ maxWidth: 320, fontSize: 16 }}>
      n · S · G &lt; t / 2
    </div>
    <p className='prose' style={{ maxWidth: '66ch', marginTop: 20 }}>
      Negative gradients are stored in two’s complement modulo t, so the aggregate is only readable while it stays inside (−t/2, t/2). Past
      that bound the sum wraps and decodes to a confidently wrong sign — no error, just a corrupted model. The invariant is enforced
      on-chain at request time, and again in both the Rust and TypeScript encoders.
    </p>

    <hr className='section-rule' />

    <h2 className='display-title' style={{ fontSize: 30, marginBottom: 20 }}>
      Not in v1
    </h2>
    <p className='prose' style={{ maxWidth: '66ch' }}>
      Input-validity proofs (a participant can submit an out-of-range gradient and skew the aggregate), client allowlisting, differential
      privacy, Byzantine-robust aggregation, models larger than one ciphertext, and gradient compression.
    </p>

    <hr className='section-rule soft' />

    <div className='kicker'>Credits</div>
    <p className='prose muted' style={{ marginTop: 10 }}>
      Design and narrative adapted from the original WEFT demo by{' '}
      <a href='https://github.com/auryn-macmillan/weft' target='_blank' rel='noopener noreferrer' style={{ color: 'var(--accent)' }}>
        auryn-macmillan/weft
      </a>
      .
    </p>
  </section>
)

export default About
