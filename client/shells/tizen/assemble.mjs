// Run after `vite build --config vite.tizen.config.ts`.
// Builds a clean dist-tizen/app/ (the folder `tizen package` signs) and checks the bundle
// for APIs that do not exist in Chromium 63 (Tizen 5.0).
// The shared TV shell part (boot.js, index.html with window.__transitApp/__transitBundle, the
// content-hash version, the /tv/ bundle and boot.js's ES5 guard) is transit-ui's
// assemble-shell.mjs, vendored next to this file; the app config is src/app-config.json.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractFonts } from '../../src/ui/transit/extract-fonts.mjs'
import { assembleShell, readAppConfig } from './assemble-shell.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..') // client/
const buildDir = join(root, 'dist-tizen', 'build')
const appDir = join(root, 'dist-tizen', 'app')
// The UI the Route server hands out for in-app updates (served at /tv/, see docker/Dockerfile).
const tvDir = join(root, 'dist-tizen', 'tv')

// The oldest shell (boot.js SHELL_VERSION) this UI runs on. Raise it to SHELL_VERSION only when
// the UI starts to need something a new shell brings (a loader API, a config.xml privilege):
// older installs are then told to reinstall instead of being offered the update.
const SHELL_MIN = 1

// ---- Pattern lists: extend here ---------------------------------------------------------
const JS_FORBIDDEN = [
  '.flatMap(',
  '.flat()',
  'Object.fromEntries',
  '.replaceAll(',
  '.matchAll(',
  '.trimStart(',
  '.trimEnd(',
  'Promise.allSettled',
  'globalThis',
  'queueMicrotask',
  'AbortController',
  'ResizeObserver',
  '.replaceChildren(',
  'structuredClone',
  'import(', // dynamic import must not survive in the single-file bundle
]
// Occurrences that are guarded by a feature test and never run on Chromium 63 (epub.js falls back to
// window resize listeners when ResizeObserver is missing). Keyed by the forbidden pattern.
const JS_FEATURE_DETECTED = {
  ResizeObserver: [/typeof ResizeObserver/, /resizeObservers\(\)\{this\.observer=new ResizeObserver/],
}
const CSS_FORBIDDEN = [
  'aspect-ratio',
  'inset:',
  'clamp(',
  ':focus-visible',
  ':is(',
  ':where(',
  ':has(',
  'backdrop-filter',
]
// `gap:` is fine in grid (grid-gap, or gap on a grid container) but not in flexbox on Chromium 63.
const CSS_WARN_GAP = /(^|[^-\w])gap\s*:/g
// -----------------------------------------------------------------------------------------

const CONTEXT = 40

function fail(msg) {
  console.error(`\nassemble: ${msg}`)
  process.exit(1)
}

function snippet(text, start, len) {
  const from = Math.max(0, start - CONTEXT)
  const to = Math.min(text.length, start + len + CONTEXT)
  return text.slice(from, to).replace(/\s+/g, ' ')
}

function findAll(text, needle) {
  const hits = []
  let i = text.indexOf(needle)
  while (i !== -1) {
    hits.push(i)
    i = text.indexOf(needle, i + needle.length)
  }
  return hits
}

/** Returns { errors: string[], warnings: string[] } for one file's text. */
export function compatGuard(file, text, forbidden, gapRegex, allowed = {}) {
  const errors = []
  const warnings = []
  for (const pat of forbidden) {
    for (const off of findAll(text, pat)) {
      const ctx = text.slice(Math.max(0, off - 80), off + pat.length + 60)
      if ((allowed[pat] || []).some((re) => re.test(ctx))) continue
      errors.push(`${file} @${off}: "${pat}"  ...${snippet(text, off, pat.length)}...`)
    }
  }
  if (gapRegex) {
    for (const m of text.matchAll(gapRegex)) {
      const off = m.index + m[1].length
      warnings.push(
        `${file} @${off}: gap declaration - verify it is inside a grid container (flex gap is missing in Chromium 63)  ...${snippet(text, off, 4)}...`,
      )
    }
  }
  return { errors, warnings }
}

const jsSrc = join(buildDir, 'app.js')
const cssSrc = join(buildDir, 'app.css')
if (!existsSync(jsSrc)) {
  fail(`bundle not found: ${jsSrc}\nRun "npm run build:tizen" (the Vite build must run first).`)
}
if (!existsSync(cssSrc)) {
  fail(
    `stylesheet not found: ${cssSrc}\nVite emitted no CSS (check build.lib.cssFileName in vite.tizen.config.ts). index.html links app.css, so this is an error.`,
  )
}

rmSync(appDir, { recursive: true, force: true })
mkdirSync(appDir, { recursive: true })
for (const f of ['config.xml', 'icon.png']) {
  const src = join(here, f)
  if (!existsSync(src)) fail(`missing shell file: ${src}`)
  cpSync(src, join(appDir, f))
}
cpSync(jsSrc, join(appDir, 'app.js'))

// Vite's library build inlines every font of fonts.css into app.css as base64; the shared transit-ui
// helper moves them out into fonts/ (woff2 only, Chromium 63 reads woff2) and checks every url().
const fonts = extractFonts(readFileSync(cssSrc, 'utf8'), { outDir: appDir, woff2Only: true })
writeFileSync(join(appDir, 'app.css'), fonts.css)

// ---- boot.js, index.html, version stamp and the /tv/ update bundle (shared) --------------
let shell
try {
  shell = assembleShell({
    shellDir: here,
    appDir,
    tvDir,
    app: readAppConfig(join(root, 'src', 'app-config.json')),
    jsBuf: readFileSync(jsSrc),
    cssBuf: Buffer.from(fonts.css, 'utf8'),
    shellMin: SHELL_MIN,
    jsForbidden: JS_FORBIDDEN,
  })
} catch (e) {
  fail(e.message)
}

const js = compatGuard('app.js', readFileSync(jsSrc, 'utf8'), JS_FORBIDDEN, null, JS_FEATURE_DETECTED)
const css = compatGuard('app.css', fonts.css, CSS_FORBIDDEN, CSS_WARN_GAP)

for (const w of css.warnings) console.warn(`WARNING ${w}`)
const errors = [...js.errors, ...css.errors, ...shell.errors]
if (errors.length) {
  console.error(`\nCompatibility guard failed (${errors.length} hit${errors.length === 1 ? '' : 's'}); Tizen 5.0 runs Chromium 63:`)
  for (const e of errors) console.error(`  ${e}`)
  process.exit(1)
}

for (const f of ['app.js', 'app.css']) {
  const size = statSync(join(appDir, f)).size
  console.log(`${f}: ${size} bytes (${(size / 1024).toFixed(1)} KB)`)
}
console.log(`fonts: ${fonts.files.join(', ')}`)

console.log(`UI ${shell.version} (shell ${shell.shellVersion}, shellMin ${SHELL_MIN})`)
console.log(`Assembled ${appDir} and ${tvDir}`)
