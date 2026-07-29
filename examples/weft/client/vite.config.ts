// SPDX-License-Identifier: LGPL-3.0-only
//
// This file is provided WITHOUT ANY WARRANTY;
// without even the implied warranty of MERCHANTABILITY
// or FITNESS FOR A PARTICULAR PURPOSE.

import { createRequire } from 'node:module'
import path from 'path'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { nodePolyfills } from 'vite-plugin-node-polyfills'
import topLevelAwait from 'vite-plugin-top-level-await'
import viteTsconfigPaths from 'vite-tsconfig-paths'

const require = createRequire(import.meta.url)

/**
 * Absolute path to a node-polyfill shim's **ESM** build.
 *
 * `require.resolve` hands back `dist/index.cjs` (the `require` condition). Aliasing to
 * that makes Vite pre-bundle the shim through its CJS interop, which produces a
 * circular `__vite__cjsImport…` binding and a "cannot access lexical declaration
 * before initialization" crash at runtime. The shims ship an ESM build alongside it;
 * point at that instead.
 */
function shim(name: 'buffer' | 'global' | 'process'): string {
  return require.resolve(`vite-plugin-node-polyfills/shims/${name}`).replace(/dist[\\/]index\.cjs$/, 'dist/index.js')
}

export default defineConfig({
  base: '/',
  define: {
    global: 'globalThis',
  },
  optimizeDeps: {
    esbuildOptions: { target: 'esnext' },
    // The proving stack must not be pre-bundled. Vite rewrites the worker URLs bb.js
    // constructs at runtime, and the browser then refuses `main.worker.js` /
    // `thread.worker.js` with an empty MIME type. The Noir packages ship WASM with the
    // same problem.
    exclude: ['@aztec/bb.js', '@noir-lang/noir_js', '@noir-lang/noirc_abi', '@noir-lang/acvm_js'],
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      // @interfold/sdk is published pre-bundled with node-polyfill shims baked into
      // its dist. Rollup resolves those specifiers relative to the SDK's own
      // directory, which does not carry the plugin as a dependency, so point them at
      // the copy installed here instead.
      'vite-plugin-node-polyfills/shims/buffer': shim('buffer'),
      'vite-plugin-node-polyfills/shims/global': shim('global'),
      'vite-plugin-node-polyfills/shims/process': shim('process'),
    },
  },
  worker: {
    format: 'es',
  },
  // The Interfold SDK's BFV encryption is WASM with a top-level await; buffer is
  // needed by viem's dependencies in the browser.
  plugins: [topLevelAwait(), react(), viteTsconfigPaths(), nodePolyfills({ include: ['buffer'] })],
  server: {
    port: 3000,
    // Required for the WASM crypto to use SharedArrayBuffer.
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
})
