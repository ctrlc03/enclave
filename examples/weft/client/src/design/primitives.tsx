// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { useMemo, type ReactNode } from 'react'

/* ============================================================
   Side rule — a vertical hairline with a tracked-out label, the
   motif used by the hero and each phase section.
   ============================================================ */
export function Rail({ label }: { label: string }) {
  return (
    <div className='rail'>
      <span className='vline' />
      <span className='label'>{label}</span>
    </div>
  )
}

/* ============================================================
   Hand-drawn strike, for the accent word in the hero.
   ============================================================ */
export function Strike({ children }: { children: ReactNode }) {
  return (
    <span className='strike'>
      {children}
      <svg viewBox='0 0 200 20' preserveAspectRatio='none' aria-hidden='true'>
        <path d='M2,16 Q60,4 120,10 T198,6' />
      </svg>
    </span>
  )
}

/* ============================================================
   Ciphertext blob.

   Deterministic from a seed so a given hospital always renders the same blob
   across reloads. Decorative — it stands in for a payload that is genuinely
   on-chain and genuinely unreadable, but these bytes are not that payload.
   ============================================================ */
const HEX = '0123456789abcdef'

export function Cipher({
  seed = 42,
  length = 160,
  blockSize = 4,
  highlight = false,
}: {
  seed?: number
  length?: number
  blockSize?: number
  highlight?: boolean
}) {
  const blocks = useMemo(() => {
    let state = seed + length
    let raw = ''
    for (let i = 0; i < length; i++) {
      state = (state * 16807 + 7) % 2147483647
      raw += HEX[state & 15]
    }
    const step = Math.max(1, Math.floor(blockSize))
    const out: string[] = []
    for (let i = 0; i < raw.length; i += step) out.push(raw.slice(i, i + step))
    return out
  }, [seed, length, blockSize])

  return (
    <span className='cipher'>
      {blocks.map((block, index) => (
        <span
          key={index}
          className='blk'
          style={{
            animationDelay: `${index * 16}ms`,
            color: highlight && index % 7 === 0 ? 'var(--accent)' : undefined,
          }}
        >
          {block}{' '}
        </span>
      ))}
    </span>
  )
}

/* ============================================================
   Committee seals — one per member, filled once the key is out.
   ============================================================ */
export function Seals({ signed, total }: { signed: number; total: number }) {
  return (
    <div className='seals'>
      {Array.from({ length: total }).map((_, index) => (
        <div key={index} className={`seal ${index < signed ? 'signed' : ''}`}>
          {index < signed ? '✓' : String(index + 1).padStart(2, '0')}
        </div>
      ))}
    </div>
  )
}

/* ============================================================
   Stat — mono label over a serif figure.
   ============================================================ */
export function Stat({ label, value, unit, hint }: { label: string; value: ReactNode; unit?: string; hint?: string }) {
  return (
    <div className='stat'>
      <div className='lbl'>{label}</div>
      <div className='val'>
        {value}
        {unit ? <small>{unit}</small> : null}
      </div>
      {hint ? <div className='hint'>{hint}</div> : null}
    </div>
  )
}

/* ============================================================
   Page head — kicker + display title + optional right slot.
   ============================================================ */
export function PageHead({ kicker, title, right }: { kicker: string; title: string; right?: ReactNode }) {
  return (
    <div className='page-head'>
      <div>
        <div className='kicker'>{kicker}</div>
        <h1 className='display-title' style={{ marginTop: 10 }}>
          {title}
        </h1>
      </div>
      {right ? <div>{right}</div> : null}
    </div>
  )
}
