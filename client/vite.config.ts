import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import preact from '@preact/preset-vite'
import { commitHash } from './build-info'
import { buildId, stampServiceWorker } from './src/offline/sw-version'

// Web build. Served by the Route server in production; `npm run dev` for local work.
// The dev proxy mirrors the server's `/api/*` (docs/api.md). Override the target with ROUTE_URL.
// `npm run dev` with `?mock=1` needs no server at all (src/mock, dev only).
const routeUrl = process.env.ROUTE_URL || 'http://localhost:7338'

/**
 * Stamps dist/sw.js (copied as-is from public/) with an id of this build's output files, so each
 * deploy gets its own app-shell cache and the old ones are purged (src/offline/sw-version.ts).
 */
function swVersion(): Plugin {
  let outDir = 'dist'
  return {
    name: 'route-sw-version',
    apply: 'build',
    configResolved(c) {
      outDir = resolve(c.root, c.build.outDir)
    },
    writeBundle(_options, bundle) {
      const file = join(outDir, 'sw.js')
      if (!existsSync(file)) this.error('dist/sw.js not found: public/sw.js must be copied before writeBundle')
      writeFileSync(file, stampServiceWorker(readFileSync(file, 'utf8'), buildId(Object.keys(bundle))))
    },
  }
}

export default defineConfig({
  plugins: [preact(), swVersion()],
  base: './',
  define: { __TIZEN__: 'false', __ROUTE_COMMIT__: JSON.stringify(commitHash()) },
  server: {
    port: 5173,
    // Loopback by default (no firewall prompt); `npm run dev -- --host` to test from a phone.
    host: '127.0.0.1',
    proxy: {
      '/api': { target: routeUrl, changeOrigin: true },
    },
  },
  build: { outDir: 'dist', target: 'es2020' },
})
