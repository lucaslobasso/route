// Vite config for the video player harness only (never used by the app build).
//   HARNESS_MEDIA=<folder> npx vite --config src/player/video/dev/vite.harness.config.mjs
// Test media (VP9, so the open-source Chromium of Playwright can decode them):
//   ffmpeg -f lavfi -i testsrc2=size=1280x720:rate=30:duration=60 -f lavfi -i sine=frequency=440:duration=60 -c:v libvpx-vp9 -b:v 600k -c:a libopus land.webm
//   ffmpeg -f lavfi -i testsrc2=size=720x1280:rate=30:duration=40 -c:v libvpx-vp9 -b:v 500k -an port.webm
//   ffmpeg -i land.webm -vf "fps=1/2,scale=160:-1,tile=10x3" -frames:v 1 land-sprite.jpg   (port: tile=10x2)

import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))

export default defineConfig({
  root: here,
  publicDir: process.env.HARNESS_MEDIA || false,
  plugins: [preact()],
  define: { __TIZEN__: 'false' },
  resolve: {
    alias: [{ find: /^\.\.\/\.\.\/api\/route$/, replacement: fileURLToPath(new URL('./route-stub.ts', import.meta.url)) }],
  },
  server: { host: '127.0.0.1', port: 5199, strictPort: true },
})
