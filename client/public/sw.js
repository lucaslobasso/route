// Route service worker (phone / tablet PWA). Plain ES2017, no build step. App shell only:
//  - page loads (navigations): network first, the cached index page when the server cannot be reached.
//    Never the cached page while online: after a deploy it names hashed files that are gone (blank page).
//  - app files (same-origin static files): stale-while-revalidate, so the app opens offline
//  - everything else (the API, files, thumbnails, streams): the network, untouched. No offline downloads.
//    Anything carrying a hidden token (?ht=, hidden sources) is never cached, wherever it points.
// The shell cache is per build: the build stamps BUILD (src/offline/sw-version.ts), so a deploy
// ships a new sw.js, and activating it deletes the shell caches of older builds.
var BUILD = '__ROUTE_BUILD__'
var SHELL_PREFIX = 'route-shell-'
var SHELL_CACHE = SHELL_PREFIX + BUILD

/** Cache names to delete on activate: other builds' shell caches. */
function staleCaches(names, current) {
  return names.filter(function (n) { return n.indexOf(SHELL_PREFIX) === 0 && n !== current })
}

/** True for a query string with a hidden token (ht=...). */
function hasHiddenToken(search) {
  return /(^\?|[?&])ht=/.test(search || '')
}

/**
 * 'page' (network first, cached index offline), 'shell' (stale-while-revalidate)
 * or 'network' (do not intercept). `mode` is the request mode ('navigate' for page loads),
 * `search` the query string.
 */
function classify(pathname, method, sameOrigin, mode, search) {
  if (method !== 'GET' || !sameOrigin) return 'network'
  if (hasHiddenToken(search)) return 'network'
  if (/^\/(api|tv)\//.test(pathname)) return 'network'
  if (mode === 'navigate') return 'page'
  return 'shell'
}

/** Page loads: the server's index page; the cached one (the app is a single page) when it cannot be reached. */
function networkFirst(request) {
  var key = new Request(self.registration.scope)
  var cached = function () {
    return caches.open(SHELL_CACHE).then(function (cache) { return cache.match(key, { ignoreSearch: true }) })
  }
  return fetch(request).then(function (res) {
    if (res && res.ok && res.type === 'basic') {
      var copy = res.clone()
      caches.open(SHELL_CACHE).then(function (cache) { return cache.put(key, copy) }).then(undefined, function () {})
      return res
    }
    // A reverse proxy answering 5xx while Route is down: the cached app is more useful than its error page.
    if (res && res.status >= 500) return cached().then(function (hit) { return hit || res })
    return res
  }, function (err) {
    return cached().then(function (hit) {
      if (hit) return hit
      throw err
    })
  })
}

function staleWhileRevalidate(request) {
  return caches.open(SHELL_CACHE).then(function (cache) {
    return cache.match(request).then(function (hit) {
      var network = fetch(request).then(function (res) {
        if (res && res.ok && res.type === 'basic') cache.put(request, res.clone())
        return res
      })
      if (hit) {
        network.catch(function () {})
        return hit
      }
      return network
    })
  })
}

if (typeof self !== 'undefined' && self.addEventListener && typeof Response !== 'undefined') {
  self.addEventListener('install', function () { self.skipWaiting() })
  self.addEventListener('activate', function (e) {
    e.waitUntil(caches.keys().then(function (names) {
      return Promise.all(staleCaches(names, SHELL_CACHE).map(function (n) { return caches.delete(n) }))
    }).then(undefined, function () {}).then(function () { return self.clients.claim() }))
  })

  self.addEventListener('fetch', function (e) {
    var req = e.request
    var url = new URL(req.url)
    var kind = classify(url.pathname, req.method, url.origin === self.location.origin, req.mode, url.search)
    if (kind === 'page') e.respondWith(networkFirst(req))
    else if (kind === 'shell') e.respondWith(staleWhileRevalidate(req))
  })

  // The page tells the worker which files make up the shell it just loaded (hashed names).
  self.addEventListener('message', function (e) {
    var d = e.data
    if (!d || d.type !== 'cache-shell' || !Array.isArray(d.urls)) return
    e.waitUntil(caches.open(SHELL_CACHE).then(function (cache) {
      return Promise.all(d.urls.map(function (u) {
        return cache.match(u).then(function (hit) {
          return hit || cache.add(u).catch(function () {})
        })
      }))
    }))
  })
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { classify: classify, staleCaches: staleCaches, SHELL_CACHE: SHELL_CACHE }
}
