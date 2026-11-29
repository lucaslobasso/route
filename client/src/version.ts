// The app version (single source: client/package.json) and the build's commit hash.

import { version } from '../package.json'

declare const __ROUTE_COMMIT__: string

export const VERSION: string = version
export const BUILD: string = typeof __ROUTE_COMMIT__ === 'string' ? __ROUTE_COMMIT__ : 'dev'
