// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React, { useMemo, useState } from 'react'

import { getPreset } from '@weft-e3/sdk'
import type { ParamSetId } from '@weft-e3/sdk'
import { useAccount } from 'wagmi'

import RoundDeadline from '@/components/RoundDeadline'
import RoundStatusLine from '@/components/RoundStatusLine'
import { Cipher } from '@/design/primitives'
import { HOSPITALS, hospitalForAddress, syntheticGradients } from '@/lib/content/hospitals'
import { E3Stage } from '@/lib/e3'
import { STEPS, currentStep, statusMessage } from '@/lib/steps'
import type { RoundState } from '@/hooks/useRound'
import { useRoundCost } from '@/hooks/useRoundCost'
import { useStartRound } from '@/hooks/useStartRound'
import { useSubmitGradients } from '@/hooks/useSubmitGradients'

function shorten(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`
}

/**
 * Everything about the live round in one card: where it is, what to do next, and the
 * result when it lands. The action button changes with the round's state, so there is
 * only ever one thing to press.
 */
const RoundCard: React.FC<{ round: RoundState }> = ({ round }) => {
  const { address, isConnected } = useAccount()
  const start = useStartRound()
  const cost = useRoundCost()
  const submit = useSubmitGradients()
  const [showPlaintext, setShowPlaintext] = useState(false)

  const hospital = hospitalForAddress(address)
  const { config, publicKey, stage } = round

  const gradients = useMemo(() => (hospital && config ? syntheticGradients(hospital.seed, config.modelSize) : null), [hospital, config])

  const current = currentStep(round)
  const failed = stage === E3Stage.Failed
  const noRound = round.e3Id === null || stage === E3Stage.None || failed

  const alreadySubmitted = Boolean(address && round.submitted.some((s) => s.toLowerCase() === address.toLowerCase()))
  const starting = start.phase === 'quoting' || start.phase === 'approving' || start.phase === 'requesting'
  const submitting =
    submit.phase === 'encrypting' || submit.phase === 'proving' || submit.phase === 'submitting' || submit.phase === 'confirming'
  const canSubmit = Boolean(isConnected && hospital && config && publicKey && gradients && stage === E3Stage.KeyPublished)

  const preset = config ? getPreset(config.paramSet as ParamSetId) : null

  return (
    <div className='panel col gap-6'>
      <div className='between wrap'>
        <div className='row gap-3'>
          <h2 className='panel-title'>{noRound ? 'No round open' : `Round ${round.e3Id?.toString()}`}</h2>
          {config ? (
            <span className='kicker'>
              {config.numClients} clients · {config.modelSize} params · ±{(1 / config.scaleFactor).toFixed(4)}
            </span>
          ) : null}
        </div>
        {preset && !preset.secure ? <span className='badge pending'>dev preset</span> : null}
      </div>

      <RoundStatusLine
        message={failed ? 'Round failed' : statusMessage(round)}
        busy={!noRound && current < STEPS.length - 1}
        done={current === STEPS.length - 1}
        failed={failed}
      />

      {noRound ? null : <RoundDeadline round={round} />}

      {/* --- Action --- */}
      {!isConnected ? (
        <p className='muted' style={{ margin: 0 }}>
          Connect a wallet to start a round or take part as a hospital.
        </p>
      ) : noRound ? (
        <div className='col gap-3'>
          <div className='between wrap'>
            <span className='kicker' style={{ maxWidth: '38ch' }}>
              Opens a round for {HOSPITALS.length} hospitals. Anyone holding the fee token can.
            </span>
            <button className='btn' disabled={starting || cost.affordable === false} onClick={() => void start.start()}>
              {start.phase === 'quoting'
                ? 'Quoting fee…'
                : start.phase === 'approving'
                  ? 'Approving fee…'
                  : start.phase === 'requesting'
                    ? 'Opening…'
                    : 'Start a round'}
            </button>
          </div>

          {/* What it costs, before anything is signed. */}
          {cost.feeLabel ? (
            <div className='between wrap'>
              <span className='kicker'>
                Fee {cost.feeLabel} · you hold {cost.balanceLabel}
              </span>
              {cost.affordable ? null : <span className='badge pending'>insufficient balance</span>}
            </div>
          ) : cost.loading ? (
            <span className='kicker'>Checking the fee…</span>
          ) : null}

          {!cost.affordable && cost.feeLabel ? (
            <div className='notice'>
              This account cannot cover the fee. The deploy mints fee tokens to anvil account 0 (0xf39F…2266) — connect that account, or
              send it some tokens.
            </div>
          ) : null}

          {start.detail ? <span className='kicker'>{start.detail}</span> : null}
        </div>
      ) : !hospital ? (
        <div className='col gap-3'>
          <span className='kicker'>
            {shorten(address ?? '')} is not one of this round's hospitals. To submit gradients, switch to one of these:
          </span>
          <div>
            {HOSPITALS.map((h) => {
              const done = round.submitted.some((s) => s.toLowerCase() === h.address.toLowerCase())
              return (
                <div key={h.id} className='party-row'>
                  <div>
                    <p className='name'>{h.name}</p>
                    <div className='meta'>{shorten(h.address)}</div>
                  </div>
                  <span className={`badge ${done ? 'done' : 'pending'}`}>{done ? 'submitted' : 'waiting'}</span>
                </div>
              )
            })}
          </div>
        </div>
      ) : (
        <div className='col gap-3'>
          <div className='between wrap'>
            <span className='kicker'>{hospital.name} · your gradient stays local until it is encrypted</span>
            <button className='chip' onClick={() => setShowPlaintext((v) => !v)}>
              {showPlaintext ? 'Hide' : 'Reveal'} plaintext
            </button>
          </div>

          {showPlaintext && gradients ? (
            <div className='mono' style={{ fontSize: 11, lineHeight: 1.9, color: 'var(--ink-soft)' }}>
              {Array.from(gradients.slice(0, 12))
                .map((g) => g.toFixed(4))
                .join('   ')}
              {gradients.length > 12 ? ' …' : ''}
            </div>
          ) : null}

          {submit.submission ? (
            <div className='col gap-2'>
              <div className='kicker'>
                {submit.submission.ciphertext.length.toLocaleString()} bytes ciphertext + {submit.submission.proof.length.toLocaleString()}{' '}
                bytes proof
              </div>
              <Cipher seed={hospital.seed * 977} length={120} highlight />
            </div>
          ) : null}

          <div className='between wrap'>
            <span className='kicker' style={{ maxWidth: '40ch' }}>
              {submit.detail ?? (alreadySubmitted ? 'Already submitted this round' : '')}
            </span>
            <button
              className='btn'
              disabled={!canSubmit || alreadySubmitted || submitting}
              onClick={() => {
                if (round.e3Id !== null && config && publicKey && gradients) {
                  void submit.submit(gradients, round.e3Id, config, publicKey)
                }
              }}
            >
              {submit.phase === 'encrypting'
                ? 'Encrypting…'
                : submit.phase === 'proving'
                  ? 'Proving…'
                  : submit.phase === 'submitting'
                    ? 'Confirm in wallet…'
                    : submit.phase === 'confirming'
                      ? 'Mining…'
                      : alreadySubmitted
                        ? 'Published'
                        : 'Encrypt & publish'}
            </button>
          </div>
        </div>
      )}

      {/* --- Result --- */}
      {round.aggregate ? (
        <div className='result'>
          <div className='kicker'>Averaged gradient — first 8 of {round.aggregate.length}</div>
          <div className='mono' style={{ marginTop: 10, fontSize: 12, lineHeight: 1.9, color: 'var(--ink-soft)' }}>
            {Array.from(round.aggregate.slice(0, 8))
              .map((value) => value.toFixed(5))
              .join('   ')}
          </div>
        </div>
      ) : null}

      {start.error ? <div className='notice'>{start.error}</div> : null}
      {submit.error ? <div className='notice'>{submit.error}</div> : null}
      {round.error ? <div className='notice'>{round.error}</div> : null}
    </div>
  )
}

export default RoundCard
