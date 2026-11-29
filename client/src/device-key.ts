import { deviceKey as shellDeviceKey } from './ui/transit/src/shell/shell'
import { loadDeviceKey } from './store'

/** The transit device key: the TV package's own (SHELL_VERSION 2), else one typed into Settings > Server. Null on the web. */
export function currentDeviceKey(): string | null {
  return shellDeviceKey() || loadDeviceKey() || null
}
