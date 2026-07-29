// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React from 'react'

import { Link, useLocation } from 'react-router-dom'

import ConnectButton from '@/components/ConnectButton'

const PAGES = [
  { label: 'Round', path: '/' },
  { label: 'Attacker view', path: '/attacker' },
  { label: 'About', path: '/about' },
]

const Navbar: React.FC = () => {
  const { pathname } = useLocation()

  return (
    <header className='topbar'>
      <Link to='/' className='brand'>
        <span className='glyph' />
        <span>Weft</span>
      </Link>

      <nav className='max-md:hidden'>
        {PAGES.map(({ label, path }) => (
          <Link key={label} to={path} aria-current={pathname === path ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </nav>

      <div className='right'>
        <span className='kicker max-lg:hidden'>Encrypted federated training</span>
        <ConnectButton />
      </div>
    </header>
  )
}

export default Navbar
