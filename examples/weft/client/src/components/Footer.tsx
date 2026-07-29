// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React from 'react'

import { GithubLogo } from '@phosphor-icons/react'

const Footer: React.FC = () => (
  <footer className='footer'>
    <span>Weft — Weighted Encrypted Federated Training</span>
    <span className='muted max-md:hidden'>FHE + threshold MPC on Interfold</span>
    <div className='links'>
      <a href='https://github.com/auryn-macmillan/weft' target='_blank' rel='noopener noreferrer' aria-label='Original WEFT demo'>
        <GithubLogo size={17} />
      </a>
    </div>
  </footer>
)

export default Footer
