// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React from 'react'

/**
 * One line saying what the round is doing.
 *
 * Deliberately not a progress bar: the round spends almost all its wall-clock time in
 * a single step (the DKG) that emits nothing until it finishes, so a bar would sit
 * frozen and imply something is wrong. A spinner and a sentence are honest about it.
 */
const RoundStatusLine: React.FC<{ message: string; busy: boolean; done?: boolean; failed?: boolean }> = ({
  message,
  busy,
  done,
  failed,
}) => (
  <div className={`status ${failed ? 'failed' : done ? 'done' : ''}`}>
    {busy && !failed ? (
      <svg className='spin' width='13' height='13' viewBox='0 0 24 24' fill='none' aria-hidden='true'>
        <circle cx='12' cy='12' r='10' stroke='currentColor' strokeWidth='2.5' opacity='0.2' />
        <path d='M12 2a10 10 0 0 1 10 10' stroke='currentColor' strokeWidth='2.5' strokeLinecap='round' />
      </svg>
    ) : null}
    {done && !failed ? (
      <svg width='13' height='13' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='3' strokeLinecap='round'>
        <polyline points='20 6 9 17 4 12' />
      </svg>
    ) : null}
    <span>{message}</span>
  </div>
)

export default RoundStatusLine
