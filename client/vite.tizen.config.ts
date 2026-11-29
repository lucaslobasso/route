import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'
import { commitHash } from './build-info'

// Tizen build. A Tizen app runs from file://, where module scripts are blocked, so this
// emits one classic script (IIFE) lowered to the Chromium 63 engine of Tizen 5.0 (es2017:
// no optional chaining or nullish coalescing survive). Packaging (config.xml, assemble and
// package scripts) belongs in shells/tizen/.
export default defineConfig({
  plugins: [preact()],
  define: { __TIZEN__: 'true', __ROUTE_COMMIT__: JSON.stringify(commitHash()), 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: 'dist-tizen/build',
    target: 'chrome63',
    cssTarget: 'chrome63',
    lib: {
      entry: 'src/main.tsx',
      formats: ['iife'],
      name: 'Route',
      fileName: () => 'app.js',
      cssFileName: 'app',
    },
  },
})
