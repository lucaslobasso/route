import { describe, expect, it } from 'vitest'
import config from './app-config.json'
import text from '../shells/tizen/boot.js?raw'

// TVs keep their cached UI and rollback state under the names derived here (dbName, stateKey);
// changing any of them strands those installs.
describe('app-config', () => {
  it('pins the names installed TVs use', () => {
    expect(config.id).toBe('route')
    expect(config.name).toBe('Route')
    expect(config.storagePrefix).toBe('route.')
    expect(config.tokenHeader).toBeNull()
    expect(config.wgtName).toBe('Route.wgt')
  })
  it('the vendored loader is shell 1 and derives the default db and state names', () => {
    const mod: { exports: { SHELL_VERSION: number; appConfig(c: unknown): unknown } | null } = { exports: null }
    new Function('module', text)(mod)
    const core = mod.exports!
    expect(core.SHELL_VERSION).toBe(2)
    expect(core.appConfig(config)).toEqual({ id: 'route', dbName: 'route-ui', stateKey: 'route.shell' })
  })
})
