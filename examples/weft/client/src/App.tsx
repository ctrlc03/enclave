// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import React from 'react'

import { Navigate, Route, Routes } from 'react-router-dom'

import Footer from '@/components/Footer'
import Navbar from '@/components/Navbar'
import About from '@/pages/About'
import Attacker from '@/pages/Attacker'
import Round from '@/pages/Round'

const App: React.FC = () => (
  <div className='flex min-h-screen flex-col'>
    <Navbar />
    <div className='flex flex-1 flex-col'>
      <Routes>
        <Route path='/' element={<Round />} />
        <Route path='/attacker' element={<Attacker />} />
        <Route path='/about' element={<About />} />
        <Route path='*' element={<Navigate to='/' replace />} />
      </Routes>
    </div>
    <Footer />
  </div>
)

export default App
