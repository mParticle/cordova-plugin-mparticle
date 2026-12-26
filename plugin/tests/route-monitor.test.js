'use strict'

var assert = require('assert')
var Module = require('module')
var path = require('path')

function createHarness (initialUrl, platformId) {
  var calls = []
  var docListeners = {}
  var winListeners = {}
  var observerSuccess = null
  var observerError = null

  var loc = parseLocation(initialUrl)

  var originalPushCalls = 0
  var originalReplaceCalls = 0
  var throwOnPush = false

  function origPushState () {
    var url = arguments[2]
    originalPushCalls++
    if (throwOnPush) {
      throw new Error('SecurityError')
    }
    if (typeof url === 'string' && url.length > 0) {
      loc = parseLocation(url)
    }
    return 'pushed'
  }

  function origReplaceState () {
    var url = arguments[2]
    originalReplaceCalls++
    if (typeof url === 'string' && url.length > 0) {
      loc = parseLocation(url)
    }
    return 'replaced'
  }

  var historyObj = {
    pushState: origPushState,
    replaceState: origReplaceState
  }

  var fakeWindow = {
    history: historyObj,
    get location () {
      return loc
    },
    addEventListener: function (type, fn) {
      winListeners[type] = (winListeners[type] || []).concat(fn)
    },
    removeEventListener: function (type, fn) {
      winListeners[type] = (winListeners[type] || []).filter(function (item) {
        return item !== fn
      })
    },
    emit: function (type, event) {
      var list = (winListeners[type] || []).slice()
      list.forEach(function (fn) { fn(event) })
    }
  }

  var fakeDocument = {
    addEventListener: function (type, fn) {
      docListeners[type] = (docListeners[type] || []).concat(fn)
    },
    emit: function (type) {
      var list = (docListeners[type] || []).slice()
      list.forEach(function (fn) { fn() })
    }
  }

  var fakeCordova = {
    platformId: platformId,
    exec: function (success, error, service, action, args) {
      calls.push({ service: service, action: action, args: args })
      if (action === 'observeAutoScreenEnabled') {
        observerSuccess = success
        observerError = error
      }
    }
  }

  global.window = fakeWindow
  global.document = fakeDocument

  var origLoad = Module._load
  var modulePath = path.resolve(__dirname, '../www/mparticle.js')
  delete require.cache[modulePath]
  Module._load = function (request) {
    if (request === 'cordova') {
      return fakeCordova
    }
    return origLoad.apply(this, arguments)
  }

  var mparticle
  try {
    mparticle = require(modulePath)
  } finally {
    Module._load = origLoad
  }

  return {
    mparticle: mparticle,
    calls: calls,
    window: fakeWindow,
    document: fakeDocument,
    history: historyObj,
    origPushState: origPushState,
    origReplaceState: origReplaceState,
    setLocation: function (url) { loc = parseLocation(url) },
    setThrowOnPush: function (flag) { throwOnPush = flag },
    getOriginalPushCalls: function () { return originalPushCalls },
    getOriginalReplaceCalls: function () { return originalReplaceCalls },
    fireDeviceReady: function () { fakeDocument.emit('deviceready') },
    emitEnabled: function (val) {
      assert(observerSuccess, 'observeAutoScreenEnabled callback not registered')
      observerSuccess(val)
    },
    emitObserverError: function (err) {
      assert(observerError, 'observeAutoScreenEnabled error callback not registered')
      observerError(err)
    },
    filterCalls: function (action) {
      return calls.filter(function (c) { return c.action === action })
    },
    listenerCount: function (type) {
      return (winListeners[type] || []).length
    },
    getListeners: function (type) {
      return (winListeners[type] || []).slice()
    }
  }
}

function parseLocation (url) {
  var hashIdx = url.indexOf('#')
  var hash = hashIdx >= 0 ? url.slice(hashIdx) : ''
  var withoutHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url
  var queryIdx = withoutHash.indexOf('?')
  var search = queryIdx >= 0 ? withoutHash.slice(queryIdx) : ''
  var withoutQuery = queryIdx >= 0 ? withoutHash.slice(0, queryIdx) : withoutHash
  var pathname = withoutQuery.replace(/^[a-z]+:\/\/[^/]*/i, '') || '/'
  return { pathname: pathname, search: search, hash: hash }
}

function run () {
  // 1. Auto-screen disabled: does not patch history or attach routeKey
  var h1 = createHarness('https://localhost/home')
  h1.fireDeviceReady()
  assert.strictEqual(h1.filterCalls('observeAutoScreenEnabled').length, 1)
  h1.emitEnabled(false)
  assert.strictEqual(h1.history.pushState, h1.origPushState)
  assert.strictEqual(h1.listenerCount('popstate'), 0)
  h1.mparticle.Rokt.selectPlacements('P1', { k: 'v' }, {})
  assert.strictEqual(h1.filterCalls('selectPlacements')[0].args.length, 3)

  // 2. Enable emits initial route, strips query string, forwards routeKey on selectPlacements
  var h2 = createHarness('https://localhost/home?email=synthetic@example.com')
  h2.fireDeviceReady()
  h2.emitEnabled(true)
  var routes = h2.filterCalls('reportWrapperRoute')
  assert.strictEqual(routes.length, 1)
  assert.strictEqual(routes[0].args[0], '/home')
  assert.strictEqual(typeof routes[0].args[1], 'string')
  assert(routes[0].args[1].trim().length > 0)
  var k1 = routes[0].args[1]

  h2.mparticle.Rokt.selectPlacements('P1', {}, {})
  var placements = h2.filterCalls('selectPlacements')
  assert.strictEqual(placements[0].args.length, 4)
  assert.strictEqual(placements[0].args[3], k1)

  // 3. pushState generates a fresh routeKey synchronously before selectPlacements
  var pushRet = h2.history.pushState(null, '', '/checkout?token=synthetic')
  assert.strictEqual(pushRet, 'pushed')
  routes = h2.filterCalls('reportWrapperRoute')
  assert.strictEqual(routes.length, 2)
  assert.strictEqual(routes[1].args[0], '/checkout')
  var k2 = routes[1].args[1]
  assert.notStrictEqual(k2, k1)
  h2.mparticle.Rokt.selectPlacements('P2', {}, {})
  assert.strictEqual(h2.filterCalls('selectPlacements')[1].args[3], k2)

  // 4. replaceState on same screen keeps routeKey; replaceState to new screen emits fresh key
  assert.strictEqual(h2.history.replaceState(null, '', '/checkout?step=2'), 'replaced')
  assert.strictEqual(h2.filterCalls('reportWrapperRoute').length, 2)
  h2.mparticle.Rokt.selectPlacements('P3', {}, {})
  assert.strictEqual(h2.filterCalls('selectPlacements')[2].args[3], k2)

  h2.history.replaceState(null, '', '/confirmation')
  routes = h2.filterCalls('reportWrapperRoute')
  assert.strictEqual(routes.length, 3)
  assert.strictEqual(routes[2].args[0], '/confirmation')
  var k3 = routes[2].args[1]
  assert.notStrictEqual(k3, k2)

  // 5. popstate + hashchange dedup and return visit gets a fresh routeKey
  h2.setLocation('https://localhost/home')
  h2.window.emit('popstate')
  h2.window.emit('hashchange')
  routes = h2.filterCalls('reportWrapperRoute')
  assert.strictEqual(routes.length, 4)
  assert.strictEqual(routes[3].args[0], '/home')
  var k4 = routes[3].args[1]
  assert.notStrictEqual(k4, k1)
  assert.notStrictEqual(k4, k3)

  // 6. Hash route strips query string; plain anchor is ignored
  h2.setLocation('https://localhost/index.html#/cart?session=abc')
  h2.window.emit('hashchange')
  routes = h2.filterCalls('reportWrapperRoute')
  assert.strictEqual(routes.length, 5)
  assert.strictEqual(routes[4].args[0], '/cart')

  // 7. pushState throw does not emit a route
  h2.setThrowOnPush(true)
  assert.throws(function () {
    h2.history.pushState(null, '', '/broken')
  }, /SecurityError/)
  assert.strictEqual(h2.filterCalls('reportWrapperRoute').length, 5)
  h2.setThrowOnPush(false)

  // 8. Non-route anchor ignored when pathname unchanged
  var h3 = createHarness('https://localhost/index.html')
  h3.fireDeviceReady()
  h3.emitEnabled(true)
  assert.strictEqual(h3.filterCalls('reportWrapperRoute').length, 1)
  h3.setLocation('https://localhost/index.html#section-1')
  h3.window.emit('hashchange')
  assert.strictEqual(h3.filterCalls('reportWrapperRoute').length, 1)

  // 9. logScreenEvent clears routeKey synchronously before native false arrives
  h3.mparticle.logScreenEvent('ManualScreen', {})
  h3.mparticle.Rokt.selectPlacements('P4', {}, {})
  assert.strictEqual(h3.filterCalls('selectPlacements')[0].args.length, 3)

  // 10. Plain stop restores original history methods and removes listeners
  var hStop = createHarness('https://localhost/start')
  hStop.fireDeviceReady()
  hStop.emitEnabled(true)
  assert.notStrictEqual(hStop.history.pushState, hStop.origPushState)
  assert.notStrictEqual(hStop.history.replaceState, hStop.origReplaceState)
  assert.strictEqual(hStop.listenerCount('popstate'), 1)
  assert.strictEqual(hStop.listenerCount('hashchange'), 1)
  hStop.emitEnabled(false)
  assert.strictEqual(hStop.history.pushState, hStop.origPushState)
  assert.strictEqual(hStop.history.replaceState, hStop.origReplaceState)
  assert.strictEqual(hStop.listenerCount('popstate'), 0)
  assert.strictEqual(hStop.listenerCount('hashchange'), 0)

  // 11. Outer history wrapper preserved on stop and stale wrapper remains safe to call
  var h4 = createHarness('https://localhost/start')
  h4.fireDeviceReady()
  h4.emitEnabled(true)
  var patchedPush = h4.history.pushState
  var outerCalls = 0
  var outerPush = function () {
    outerCalls++
    return patchedPush.apply(this, arguments)
  }
  h4.history.pushState = outerPush
  h4.emitEnabled(false)
  assert.strictEqual(h4.history.pushState, outerPush)
  assert.strictEqual(h4.listenerCount('popstate'), 0)
  assert.strictEqual(h4.listenerCount('hashchange'), 0)
  var beforeRoutes = h4.filterCalls('reportWrapperRoute').length
  h4.history.pushState(null, '', '/after-stop')
  assert.strictEqual(outerCalls, 1)
  assert.strictEqual(h4.getOriginalPushCalls(), 1)
  assert.strictEqual(h4.filterCalls('reportWrapperRoute').length, beforeRoutes)

  // 12. _reportWrapperRoute normalizes whitespace-only route keys (including U+0085, U+00A0, U+FEFF) to null
  h4.mparticle._reportWrapperRoute('/x', '  \t\u0085\u00A0\uFEFF ')
  var lastRoute = h4.filterCalls('reportWrapperRoute').pop()
  assert.strictEqual(lastRoute.args[1], null)

  // 13. Re-enabling after stop leaves retained stale wrapper inert
  h4.emitEnabled(true)
  var routesAfterReenable = h4.filterCalls('reportWrapperRoute').length
  h4.setLocation('https://localhost/via-stale-outer')
  outerPush.call(h4.history, null, '', '/via-stale-outer')
  assert.strictEqual(h4.filterCalls('reportWrapperRoute').length, routesAfterReenable)

  // 14. Path segments with emails, numeric IDs, UUIDs, or long tokens are redacted
  var hPii = createHarness('https://localhost/orders/12345/users/alice@example.com/items/550e8400-e29b-41d4-a716-446655440000/reset/abc123def456ghi789')
  hPii.fireDeviceReady()
  hPii.emitEnabled(true)
  assert.strictEqual(
    hPii.filterCalls('reportWrapperRoute')[0].args[0],
    '/orders/:id/users/:id/items/:id/reset/:id'
  )

  // 15. Same-tick hash change before hashchange event reports before selectPlacements
  var callsBeforeHash = hPii.calls.length
  hPii.setLocation('https://localhost/index.html#/flash-sale#top')
  hPii.mparticle.Rokt.selectPlacements('P5', {}, {})
  var newCalls = hPii.calls.slice(callsBeforeHash)
  assert.strictEqual(newCalls.length, 2)
  assert.strictEqual(newCalls[0].action, 'reportWrapperRoute')
  assert.strictEqual(newCalls[0].args[0], '/flash-sale')
  assert.strictEqual(newCalls[1].action, 'selectPlacements')
  assert.strictEqual(newCalls[1].args[3], newCalls[0].args[1])

  // 16. Navigating between two redacted numeric ID URLs emits a fresh routeKey
  var hOrders = createHarness('https://localhost/orders/100')
  hOrders.fireDeviceReady()
  hOrders.emitEnabled(true)
  hOrders.history.pushState(null, '', '/orders/200')
  var orderRoutes = hOrders.filterCalls('reportWrapperRoute')
  assert.strictEqual(orderRoutes.length, 2)
  assert.strictEqual(orderRoutes[0].args[0], '/orders/:id')
  assert.strictEqual(orderRoutes[1].args[0], '/orders/:id')
  assert.notStrictEqual(orderRoutes[1].args[1], orderRoutes[0].args[1])

  var hExtraPii = createHarness('https://localhost/v1/profile/+1-555-0199/base/YWJjZGVm=/u/~alice/tok/a1b2c3d4e5/auth/oauth2/verify/555-0199')
  hExtraPii.fireDeviceReady()
  hExtraPii.emitEnabled(true)
  assert.strictEqual(
    hExtraPii.filterCalls('reportWrapperRoute')[0].args[0],
    '/v1/profile/:id/base/:id/u/:id/tok/:id/auth/oauth2/verify/:id'
  )

  var hResetAlpha = createHarness('https://localhost/index.html#!/reset/AbCdEfGhIjKlMnOp')
  hResetAlpha.fireDeviceReady()
  hResetAlpha.emitEnabled(true)
  assert.strictEqual(
    hResetAlpha.filterCalls('reportWrapperRoute')[0].args[0],
    '/reset/:id'
  )

  var hStaticPunct = createHarness('https://localhost/c++/help.en.html/other/eyJhbGciOi.eyJzdWIi.sig/tok/a1b2c3d4e5/base/YWJjZGVm=/u/~alice/auth/oauth2')
  hStaticPunct.fireDeviceReady()
  hStaticPunct.emitEnabled(true)
  assert.strictEqual(
    hStaticPunct.filterCalls('reportWrapperRoute')[0].args[0],
    '/c++/help.en.html/other/:id/tok/:id/base/:id/u/:id/auth/oauth2'
  )

  var hBang = createHarness('https://localhost/index.html#!/home')
  hBang.fireDeviceReady()
  hBang.emitEnabled(true)
  hBang.setLocation('https://localhost/index.html#!/product/42?ref=1#top')
  hBang.window.emit('hashchange')
  hBang.setLocation('https://localhost/index.html#!alert')
  hBang.window.emit('hashchange')
  hBang.history.pushState(null, '', '/checkout')
  hBang.history.pushState(null, '', '/index.html#!/checkout')
  var bangRoutes = hBang.filterCalls('reportWrapperRoute')
  assert.strictEqual(bangRoutes.length, 5)
  assert.strictEqual(bangRoutes[0].args[0], '/home')
  assert.strictEqual(bangRoutes[1].args[0], '/product/:id')
  assert.notStrictEqual(bangRoutes[1].args[1], bangRoutes[0].args[1])
  assert.strictEqual(bangRoutes[2].args[0], '/index.html')
  assert.strictEqual(bangRoutes[3].args[0], '/checkout')
  assert.strictEqual(bangRoutes[4].args[0], '/checkout')
  assert.notStrictEqual(bangRoutes[4].args[1], bangRoutes[3].args[1])

  var hIos = createHarness('https://localhost/index.html#/cart', 'ios')
  hIos.fireDeviceReady()
  hIos.emitEnabled(true)
  hIos.mparticle.logScreenEvent('')
  hIos.mparticle.Rokt.selectPlacements('P6', {}, {})
  assert.strictEqual(hIos.filterCalls('selectPlacements')[0].args.length, 4)
  hIos.mparticle.logScreenEvent('   ')
  hIos.mparticle.Rokt.selectPlacements('P7', {}, {})
  assert.strictEqual(hIos.filterCalls('selectPlacements')[1].args.length, 3)

  var hIosSameTick = createHarness('https://localhost/index.html#!/cart', 'ios')
  hIosSameTick.fireDeviceReady()
  hIosSameTick.emitEnabled(true)
  hIosSameTick.setLocation('https://localhost/index.html#!/checkout')
  hIosSameTick.mparticle.logScreenEvent('Checkout')
  hIosSameTick.mparticle.Rokt.selectPlacements('P8', {}, {})
  assert.strictEqual(hIosSameTick.filterCalls('selectPlacements')[0].args.length, 3)

  var hAndroid = createHarness('https://localhost/index.html#/cart', 'android')
  hAndroid.fireDeviceReady()
  hAndroid.emitEnabled(true)
  hAndroid.mparticle.logScreenEvent('Checkout')
  hAndroid.mparticle.Rokt.selectPlacements('P9', {}, {})
  assert.strictEqual(hAndroid.filterCalls('selectPlacements')[0].args.length, 4)
  hAndroid.mparticle.logScreenEvent('Checkout', [])
  hAndroid.mparticle.Rokt.selectPlacements('P10', {}, {})
  assert.strictEqual(hAndroid.filterCalls('selectPlacements')[1].args.length, 4)
  hAndroid.mparticle.logScreenEvent('Checkout', new Date())
  hAndroid.mparticle.Rokt.selectPlacements('P11', {}, {})
  assert.strictEqual(hAndroid.filterCalls('selectPlacements')[2].args.length, 4)
  hAndroid.mparticle.logScreenEvent('Checkout', {})
  hAndroid.mparticle.Rokt.selectPlacements('P12', {}, {})
  assert.strictEqual(hAndroid.filterCalls('selectPlacements')[3].args.length, 3)

  // 22. Pushing the same route again (exact or query-only change) emits a fresh routeKey
  var hSamePush = createHarness('https://localhost/product?id=1')
  hSamePush.fireDeviceReady()
  hSamePush.emitEnabled(true)
  var spKey1 = hSamePush.filterCalls('reportWrapperRoute')[0].args[1]
  hSamePush.history.pushState(null, '', '/product?id=1')
  assert.strictEqual(hSamePush.filterCalls('reportWrapperRoute').length, 2)
  var spKey2 = hSamePush.filterCalls('reportWrapperRoute')[1].args[1]
  assert.notStrictEqual(spKey2, spKey1)
  hSamePush.history.pushState(null, '', '/product?id=2')
  assert.strictEqual(hSamePush.filterCalls('reportWrapperRoute').length, 3)
  var spKey3 = hSamePush.filterCalls('reportWrapperRoute')[2].args[1]
  assert.notStrictEqual(spKey3, spKey2)
  hSamePush.mparticle.Rokt.selectPlacements('P13', {}, {})
  assert.strictEqual(hSamePush.filterCalls('selectPlacements')[0].args[3], spKey3)
  // replaceState on the same path still dedupes and keeps spKey3
  hSamePush.history.replaceState(null, '', '/product?id=3')
  assert.strictEqual(hSamePush.filterCalls('reportWrapperRoute').length, 3)
  hSamePush.mparticle.Rokt.selectPlacements('P14', {}, {})
  assert.strictEqual(hSamePush.filterCalls('selectPlacements')[1].args[3], spKey3)
  // pushState with no URL (modal state) dedupes and keeps spKey3
  hSamePush.history.pushState({ modal: true }, '')
  hSamePush.history.pushState({ modal: true }, '', undefined)
  hSamePush.history.pushState({ modal: true }, '', null)
  hSamePush.history.pushState({ modal: true }, '', '')
  assert.strictEqual(hSamePush.filterCalls('reportWrapperRoute').length, 3)
  hSamePush.mparticle.Rokt.selectPlacements('P14b', {}, {})
  assert.strictEqual(hSamePush.filterCalls('selectPlacements')[2].args[3], spKey3)

  // 23. configureAutoScreenTracking({ enabled: false }) stops monitor and blocks restarts
  var hOptOut = createHarness('https://localhost/home')
  hOptOut.mparticle.configureAutoScreenTracking({ enabled: false })
  hOptOut.fireDeviceReady()
  hOptOut.emitEnabled(true)
  assert.strictEqual(hOptOut.history.pushState, hOptOut.origPushState)
  assert.strictEqual(hOptOut.listenerCount('popstate'), 0)
  assert.strictEqual(hOptOut.filterCalls('reportWrapperRoute').length, 0)
  // Partial update with non-boolean enabled does not reverse opt-out
  hOptOut.mparticle.configureAutoScreenTracking({ enabled: undefined })
  assert.strictEqual(hOptOut.history.pushState, hOptOut.origPushState)
  // Re-enabling starts monitor once native flag is already true
  hOptOut.mparticle.configureAutoScreenTracking({ enabled: true })
  assert.notStrictEqual(hOptOut.history.pushState, hOptOut.origPushState)
  assert.strictEqual(hOptOut.filterCalls('reportWrapperRoute').length, 1)
  // Disabling while active unpatches history and clears route key
  hOptOut.mparticle.configureAutoScreenTracking({ enabled: false })
  assert.strictEqual(hOptOut.history.pushState, hOptOut.origPushState)
  assert.strictEqual(hOptOut.listenerCount('popstate'), 0)
  hOptOut.mparticle.Rokt.selectPlacements('P15', {}, {})
  assert.strictEqual(hOptOut.filterCalls('selectPlacements')[0].args.length, 3)
  // Re-emitting native true stays blocked while disabled
  hOptOut.emitEnabled(true)
  assert.strictEqual(hOptOut.history.pushState, hOptOut.origPushState)
  assert.strictEqual(hOptOut.filterCalls('reportWrapperRoute').length, 1)

  // 24. configureAutoScreenTracking({ enabled: true }) does not patch when native flag is off
  var hNativeOff = createHarness('https://localhost/home')
  hNativeOff.fireDeviceReady()
  hNativeOff.emitEnabled(false)
  hNativeOff.mparticle.configureAutoScreenTracking({ enabled: true })
  assert.strictEqual(hNativeOff.history.pushState, hNativeOff.origPushState)
  assert.strictEqual(hNativeOff.filterCalls('reportWrapperRoute').length, 0)

  // 25. configureAutoScreenTracking routeFilter and nameExtractor with error fallback and PII scrubbing
  var hCustom = createHarness('https://localhost/users/alice-smith')
  var seenFilterArgs = []
  var seenExtractorArgs = []
  hCustom.mparticle.configureAutoScreenTracking({
    routeFilter: function (routePath) {
      seenFilterArgs.push(routePath)
      if (routePath === '/skip') return false
      if (routePath === '/filter-throws') throw new Error('filter boom')
      if (routePath === '/opt-out-in-hook') {
        hCustom.mparticle.configureAutoScreenTracking({ enabled: false })
        return true
      }
      return true
    },
    nameExtractor: function (routePath, defaultName) {
      seenExtractorArgs.push([routePath, defaultName])
      if (routePath === '/users/alice-smith') return '/users/:name'
      if (routePath === '/filter-throws') return '/filter-throws-custom'
      if (routePath === '/step2') return '/step2'
      if (routePath === '/pii-custom') return 'User alice@example.com'
      if (routePath === '/extractor-throws/12345') throw new Error('extractor boom')
      if (routePath === '/extractor-blank/67890') return '   '
      return defaultName
    }
  })
  hCustom.fireDeviceReady()
  hCustom.emitEnabled(true)
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute').length, 1)
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute')[0].args[0], '/users/:name')
  assert.strictEqual(seenFilterArgs[0], '/users/alice-smith')
  assert.strictEqual(seenExtractorArgs[0][0], '/users/alice-smith')
  assert.strictEqual(seenExtractorArgs[0][1], '/users/alice-smith')

  // Filtered route is skipped and clears active routeKey so placements do not inherit stale key
  hCustom.history.pushState(null, '', '/skip')
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute').length, 1)
  hCustom.mparticle.Rokt.selectPlacements('P16', {}, {})
  assert.strictEqual(hCustom.filterCalls('selectPlacements')[0].args.length, 3)

  // nameExtractor can override digit-masked segment like /step2 (establishes live key before throw check)
  hCustom.history.pushState(null, '', '/step2')
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute').length, 2)
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute')[1].args[0], '/step2')
  var step2Key = hCustom.filterCalls('reportWrapperRoute')[1].args[1]
  hCustom.mparticle.Rokt.selectPlacements('P16a', {}, {})
  assert.strictEqual(hCustom.filterCalls('selectPlacements')[1].args[3], step2Key)

  // Throwing routeFilter fails closed (skips reporting and clears a live routeKey)
  hCustom.history.pushState(null, '', '/filter-throws')
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute').length, 2)
  hCustom.mparticle.Rokt.selectPlacements('P16b', {}, {})
  assert.strictEqual(hCustom.filterCalls('selectPlacements')[2].args.length, 3)

  // Custom names containing emails are still scrubbed
  hCustom.history.pushState(null, '', '/pii-custom')
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute').length, 3)
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute')[2].args[0], 'User :id')

  // Throwing or blank nameExtractor falls back to default masked screen name
  hCustom.history.pushState(null, '', '/extractor-throws/12345')
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute').length, 4)
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute')[3].args[0], '/extractor-throws/:id')
  hCustom.history.pushState(null, '', '/extractor-blank/67890')
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute').length, 5)
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute')[4].args[0], '/extractor-blank/:id')

  // Synchronous opt-out inside hook cancels the in-flight report
  hCustom.history.pushState(null, '', '/opt-out-in-hook')
  assert.strictEqual(hCustom.filterCalls('reportWrapperRoute').length, 5)
  hCustom.mparticle.Rokt.selectPlacements('P16c', {}, {})
  assert.strictEqual(hCustom.filterCalls('selectPlacements')[3].args.length, 3)

  // 26. OAuth #access_token= fragment and file:// URLs
  var hOauth = createHarness('file:///android_asset/www/index.html')
  hOauth.fireDeviceReady()
  hOauth.emitEnabled(true)
  assert.strictEqual(hOauth.filterCalls('reportWrapperRoute').length, 1)
  assert.strictEqual(hOauth.filterCalls('reportWrapperRoute')[0].args[0], '/android_asset/www/index.html')
  hOauth.setLocation('file:///android_asset/www/index.html#access_token=synthetic&state=123')
  hOauth.window.emit('hashchange')
  assert.strictEqual(hOauth.filterCalls('reportWrapperRoute').length, 1)
  hOauth.setLocation('file:///android_asset/www/index.html#/checkout?step=1')
  hOauth.window.emit('hashchange')
  assert.strictEqual(hOauth.filterCalls('reportWrapperRoute').length, 2)
  assert.strictEqual(hOauth.filterCalls('reportWrapperRoute')[1].args[0], '/checkout')

  // 27. Location getter throwing clears routeKey and does not propagate
  var hThrowLoc = createHarness('https://localhost/home')
  hThrowLoc.fireDeviceReady()
  hThrowLoc.emitEnabled(true)
  Object.defineProperty(hThrowLoc.window, 'location', {
    configurable: true,
    get: function () { throw new Error('location unavailable') }
  })
  assert.doesNotThrow(function () { hThrowLoc.window.emit('popstate') })
  assert.doesNotThrow(function () { hThrowLoc.window.emit('hashchange') })
  assert.doesNotThrow(function () { hThrowLoc.history.pushState(null, '', '/next') })
  assert.doesNotThrow(function () { hThrowLoc.history.replaceState(null, '', '/next') })
  assert.doesNotThrow(function () { hThrowLoc.mparticle.Rokt.selectPlacements('P17', {}, {}) })
  assert.strictEqual(hThrowLoc.filterCalls('selectPlacements').length, 1)
  assert.strictEqual(hThrowLoc.filterCalls('selectPlacements')[0].args.length, 3)

  // 28. Custom names are preserved as returned (with email and UUID safety net and 256-char cap)
  var hCustomLabels = createHarness('https://localhost/home')
  var longConfirmLabel = 'Confirm/' + new Array(30).join('ReviewStep ')
  var customLabelMap = {
    '/dotted/checkout': 'checkout.payment.review',
    '/dotted/feed': 'home.feed.main',
    '/promo/season': 'Season2024Promo',
    '/product/phone': 'iPhone15ProMax',
    '/checkout/step': 'CheckoutStep3',
    '/product/num': 'Product 123',
    '/confirm/1001': 'Confirm/Email',
    '/confirm/order': 'Order confirmation',
    '/confirm/1007': 'Confirm/BackToOrderDetails',
    '/confirm/1008': longConfirmLabel,
    '/confirm/1009': 'Confirm/ShippingAddressForm',
    '/confirm/1010': new Array(250).join('a') + ' alice@example.com',
    '/verify/1003': 'Verify/Identity',
    '/password/1004': 'Password/Settings',
    '/ticket/1005': 'Ticket/Summary',
    '/invite/friends': 'Invite/Friends',
    '/confirm/pii': 'Confirm/alice@example.com',
    '/confirm/pii-enc': 'User alice%40example.com',
    '/confirm/uuid': 'Order 550e8400-e29b-41d4-a716-446655440000',
    '/confirm/uuid-seg': 'Confirm/550e8400-e29b-41d4-a716-446655440000',
    '/confirm/uuid-paren': 'Order (550e8400-e29b-41d4-a716-446655440000)'
  }
  hCustomLabels.mparticle.configureAutoScreenTracking({
    nameExtractor: function (routePath, defaultName) {
      if (Object.prototype.hasOwnProperty.call(customLabelMap, routePath)) {
        return customLabelMap[routePath]
      }
      return defaultName
    }
  })
  hCustomLabels.fireDeviceReady()
  hCustomLabels.emitEnabled(true)
  var expectedCustomLabels = [
    ['/dotted/checkout', 'checkout.payment.review'],
    ['/dotted/feed', 'home.feed.main'],
    ['/promo/season', 'Season2024Promo'],
    ['/product/phone', 'iPhone15ProMax'],
    ['/checkout/step', 'CheckoutStep3'],
    ['/product/num', 'Product 123'],
    ['/confirm/1001', 'Confirm/Email'],
    ['/confirm/order', 'Order confirmation'],
    ['/confirm/1007', 'Confirm/BackToOrderDetails'],
    ['/confirm/1008', '/confirm/:id'],
    ['/confirm/1009', 'Confirm/ShippingAddressForm'],
    ['/confirm/1010', '/confirm/:id'],
    ['/verify/1003', 'Verify/Identity'],
    ['/password/1004', 'Password/Settings'],
    ['/ticket/1005', 'Ticket/Summary'],
    ['/invite/friends', 'Invite/Friends'],
    ['/confirm/pii', 'Confirm/:id'],
    ['/confirm/pii-enc', 'User :id'],
    ['/confirm/uuid', 'Order :id'],
    ['/confirm/uuid-seg', 'Confirm/:id'],
    ['/confirm/uuid-paren', 'Order (:id)']
  ]
  for (var li = 0; li < expectedCustomLabels.length; li++) {
    hCustomLabels.history.pushState(null, '', expectedCustomLabels[li][0])
  }
  var labelRoutes = hCustomLabels.filterCalls('reportWrapperRoute')
  assert.strictEqual(labelRoutes.length, expectedCustomLabels.length + 1)
  for (var lj = 0; lj < expectedCustomLabels.length; lj++) {
    assert.strictEqual(labelRoutes[lj + 1].args[0], expectedCustomLabels[lj][1])
  }

  // 29. State-dependent routeFilter on URL-less modal open clears key and recovers on close
  var modalOpen = false
  var hModalFilter = createHarness('https://localhost/home')
  hModalFilter.mparticle.configureAutoScreenTracking({
    routeFilter: function () {
      return !modalOpen
    }
  })
  hModalFilter.fireDeviceReady()
  hModalFilter.emitEnabled(true)
  assert.strictEqual(hModalFilter.filterCalls('reportWrapperRoute').length, 1)
  var modalKey1 = hModalFilter.filterCalls('reportWrapperRoute')[0].args[1]
  modalOpen = true
  hModalFilter.history.pushState({ modal: true }, '')
  assert.strictEqual(hModalFilter.filterCalls('reportWrapperRoute').length, 1)
  hModalFilter.mparticle.Rokt.selectPlacements('P18', {}, {})
  assert.strictEqual(hModalFilter.filterCalls('selectPlacements')[0].args.length, 3)
  modalOpen = false
  hModalFilter.window.emit('popstate')
  assert.strictEqual(hModalFilter.filterCalls('reportWrapperRoute').length, 2)
  var modalKey2 = hModalFilter.filterCalls('reportWrapperRoute')[1].args[1]
  assert.notStrictEqual(modalKey2, modalKey1)
  hModalFilter.mparticle.Rokt.selectPlacements('P19', {}, {})
  assert.strictEqual(hModalFilter.filterCalls('selectPlacements')[1].args[3], modalKey2)
  modalOpen = true
  hModalFilter.history.replaceState({ modal: true }, '')
  assert.strictEqual(hModalFilter.filterCalls('reportWrapperRoute').length, 2)
  hModalFilter.mparticle.Rokt.selectPlacements('P20', {}, {})
  assert.strictEqual(hModalFilter.filterCalls('selectPlacements')[2].args.length, 3)
  modalOpen = false
  hModalFilter.history.replaceState({ modal: false }, '')
  assert.strictEqual(hModalFilter.filterCalls('reportWrapperRoute').length, 3)
  var modalKey3 = hModalFilter.filterCalls('reportWrapperRoute')[2].args[1]
  assert.notStrictEqual(modalKey3, modalKey2)
  hModalFilter.mparticle.Rokt.selectPlacements('P21', {}, {})
  assert.strictEqual(hModalFilter.filterCalls('selectPlacements')[3].args[3], modalKey3)

  // 30. pushState to plain anchor or #access_token= does not force a new visit
  var hAnchorPush = createHarness('https://localhost/docs')
  hAnchorPush.fireDeviceReady()
  hAnchorPush.emitEnabled(true)
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 1)
  var docKey1 = hAnchorPush.filterCalls('reportWrapperRoute')[0].args[1]
  hAnchorPush.history.pushState(null, '', '/docs#intro')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 1)
  hAnchorPush.mparticle.Rokt.selectPlacements('P22', {}, {})
  assert.strictEqual(hAnchorPush.filterCalls('selectPlacements')[0].args[3], docKey1)
  hAnchorPush.history.pushState(null, '', '/docs#access_token=synthetic')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 1)
  hAnchorPush.mparticle.Rokt.selectPlacements('P23', {}, {})
  assert.strictEqual(hAnchorPush.filterCalls('selectPlacements')[1].args[3], docKey1)
  // Removing just a plain anchor does not force a new visit
  hAnchorPush.history.pushState(null, '', '/docs')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 1)
  hAnchorPush.mparticle.Rokt.selectPlacements('P24', {}, {})
  assert.strictEqual(hAnchorPush.filterCalls('selectPlacements')[2].args[3], docKey1)
  // Pathname change with an anchor still reports the new route
  hAnchorPush.history.pushState(null, '', '/guide#intro')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 2)
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute')[1].args[0], '/guide')
  // Secondary anchor changes on the same hash route do not force a new visit
  hAnchorPush.history.pushState(null, '', '/index.html#/checkout')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 3)
  var checkoutHashKey = hAnchorPush.filterCalls('reportWrapperRoute')[2].args[1]
  hAnchorPush.history.pushState(null, '', '/index.html#/checkout#step2')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 3)
  hAnchorPush.mparticle.Rokt.selectPlacements('P25', {}, {})
  assert.strictEqual(hAnchorPush.filterCalls('selectPlacements')[3].args[3], checkoutHashKey)
  // Repeating the same hash route with an unchanged secondary anchor emits a fresh key
  hAnchorPush.history.pushState(null, '', '/index.html#/checkout#step2')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 4)
  var checkoutHashKey2 = hAnchorPush.filterCalls('reportWrapperRoute')[3].args[1]
  assert.notStrictEqual(checkoutHashKey2, checkoutHashKey)
  // Removing just the secondary anchor does not force a new visit
  hAnchorPush.history.pushState(null, '', '/index.html#/checkout')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 4)
  hAnchorPush.mparticle.Rokt.selectPlacements('P26', {}, {})
  assert.strictEqual(hAnchorPush.filterCalls('selectPlacements')[4].args[3], checkoutHashKey2)
  // Hash-query changes force a fresh route key (matching pathname mode)
  hAnchorPush.history.pushState(null, '', '/index.html#/product?id=1')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 5)
  var prodHashKey1 = hAnchorPush.filterCalls('reportWrapperRoute')[4].args[1]
  hAnchorPush.history.pushState(null, '', '/index.html#/product?id=2')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 6)
  var prodHashKey2 = hAnchorPush.filterCalls('reportWrapperRoute')[5].args[1]
  assert.notStrictEqual(prodHashKey2, prodHashKey1)
  hAnchorPush.mparticle.Rokt.selectPlacements('P27', {}, {})
  assert.strictEqual(hAnchorPush.filterCalls('selectPlacements')[5].args[3], prodHashKey2)
  // Hashbang query changes also force a fresh route key
  hAnchorPush.history.pushState(null, '', '/index.html#!/product?id=1')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 7)
  var bangHashKey1 = hAnchorPush.filterCalls('reportWrapperRoute')[6].args[1]
  hAnchorPush.history.pushState(null, '', '/index.html#!/product?id=2')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 8)
  var bangHashKey2 = hAnchorPush.filterCalls('reportWrapperRoute')[7].args[1]
  assert.notStrictEqual(bangHashKey2, bangHashKey1)
  // Hash-query change with unchanged secondary anchor forces a fresh key; changing anchor does not
  hAnchorPush.history.pushState(null, '', '/index.html#/item?id=1#details')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 9)
  var itemAnchorKey1 = hAnchorPush.filterCalls('reportWrapperRoute')[8].args[1]
  hAnchorPush.history.pushState(null, '', '/index.html#/item?id=2#details')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 10)
  var itemAnchorKey2 = hAnchorPush.filterCalls('reportWrapperRoute')[9].args[1]
  assert.notStrictEqual(itemAnchorKey2, itemAnchorKey1)
  hAnchorPush.history.pushState(null, '', '/index.html#/item?id=3#specs')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 10)
  hAnchorPush.mparticle.Rokt.selectPlacements('P28', {}, {})
  assert.strictEqual(hAnchorPush.filterCalls('selectPlacements')[6].args[3], itemAnchorKey2)
  // Pathname-query change with unchanged plain fragment forces a fresh key; changing or removing fragment does not
  hAnchorPush.history.pushState(null, '', '/product?id=1#reviews')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 11)
  var prodPlainFragKey1 = hAnchorPush.filterCalls('reportWrapperRoute')[10].args[1]
  hAnchorPush.history.pushState(null, '', '/product?id=2#reviews')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 12)
  var prodPlainFragKey2 = hAnchorPush.filterCalls('reportWrapperRoute')[11].args[1]
  assert.notStrictEqual(prodPlainFragKey2, prodPlainFragKey1)
  hAnchorPush.history.pushState(null, '', '/product?id=3#specs')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 12)
  hAnchorPush.history.pushState(null, '', '/product?id=4')
  assert.strictEqual(hAnchorPush.filterCalls('reportWrapperRoute').length, 12)
  hAnchorPush.mparticle.Rokt.selectPlacements('P29', {}, {})
  assert.strictEqual(hAnchorPush.filterCalls('selectPlacements')[7].args[3], prodPlainFragKey2)

  // 31. Percent-encoded non-ASCII/spaces preserved; encoded digits, emails, and tokens stay redacted
  var hEncoded = createHarness('https://localhost/categor%C3%ADas')
  hEncoded.fireDeviceReady()
  hEncoded.emitEnabled(true)
  var encodedCases = [
    ['/help/getting%20started', '/help/getting%20started'],
    ['/%E3%82%AB%E3%83%BC%E3%83%88', '/%E3%82%AB%E3%83%BC%E3%83%88'],
    ['/%E5%95%86%E5%93%81', '/%E5%95%86%E5%93%81'],
    ['/order/%31%32%33', '/order/:id'],
    ['/user/foo%39', '/user/:id'],
    ['/caf%C3%A9%31', '/:id'],
    ['/user/v%31', '/user/:id'],
    ['/user/%3%31', '/user/:id'],
    ['/user/%3%D9%A1', '/user/:id'],
    ['/user/%a%31', '/user/:id'],
    ['/user/foo%39%E0', '/user/:id'],
    ['/base/abc%3Ddef', '/base/:id'],
    ['/u/%7Ealice', '/u/:id'],
    ['/phone/%2B1-555-0199', '/phone/:id'],
    ['/tok/abc%2Bdefghijklmnop', '/tok/:id'],
    ['/c%2B%2B', '/c%2B%2B'],
    ['/orders/12345', '/orders/:id'],
    ['/users/alice@example.com', '/users/:id'],
    ['/users/alice%40example.com', '/users/:id'],
    ['/order/%D9%A1%D9%A2%D9%A3', '/order/:id'],
    ['/phone/%DB%B0%DB%B1%DB%B2%DB%B3', '/phone/:id'],
    ['/order/%EF%BC%91%EF%BC%92', '/order/:id'],
    ['/order/%E0%A5%A7%E0%A5%A8', '/order/:id'],
    ['/order/%F0%9D%9F%8F%F0%9D%9F%90', '/order/:id'],
    ['/phone/%2B%D9%A1', '/phone/:id'],
    ['/order/%D9%A1%E0', '/order/:id'],
    ['/caf%E9', '/:id'],
    ['/order/\u0661\u0662\u0663', '/order/:id'],
    ['/order/\u0661%ZZ', '/order/:id'],
    ['/v%D9%A1/users', '/:id/users'],
    ['/%D9%85%D9%86%D8%AA%D8%AC', '/%D9%85%D9%86%D8%AA%D8%AC'],
    ['/x/%C0%B1', '/x/:id'],
    ['/x/%E0%80%B1', '/x/:id'],
    ['/%72eset/abc', '/%72eset/:id'],
    ['/a%2Eb%2Ec', '/:id'],
    ['/first.middle.last%2Ehtml', '/:id']
  ]
  for (var ei = 0; ei < encodedCases.length; ei++) {
    hEncoded.history.pushState(null, '', encodedCases[ei][0])
  }
  var encodedRoutes = hEncoded.filterCalls('reportWrapperRoute')
  assert.strictEqual(encodedRoutes.length, encodedCases.length + 1)
  assert.strictEqual(encodedRoutes[0].args[0], '/categor%C3%ADas')
  for (var ej = 0; ej < encodedCases.length; ej++) {
    assert.strictEqual(encodedRoutes[ej + 1].args[0], encodedCases[ej][1])
  }
  assert.notStrictEqual(encodedRoutes[2].args[0], encodedRoutes[3].args[0])

  // 32. Native observer error stops active monitoring, clears routeKey, and allows clean re-bind
  var hErr = createHarness('https://localhost/home')
  hErr.fireDeviceReady()
  hErr.emitEnabled(true)
  assert.notStrictEqual(hErr.history.pushState, hErr.origPushState)
  assert.notStrictEqual(hErr.history.replaceState, hErr.origReplaceState)
  assert.strictEqual(hErr.listenerCount('popstate'), 1)
  assert.strictEqual(hErr.listenerCount('hashchange'), 1)
  var errKey1 = hErr.filterCalls('reportWrapperRoute')[0].args[1]
  hErr.mparticle.Rokt.selectPlacements('P30', {}, {})
  assert.strictEqual(hErr.filterCalls('selectPlacements')[0].args[3], errKey1)

  hErr.emitObserverError('observer failed')
  assert.strictEqual(hErr.history.pushState, hErr.origPushState)
  assert.strictEqual(hErr.history.replaceState, hErr.origReplaceState)
  assert.strictEqual(hErr.listenerCount('popstate'), 0)
  assert.strictEqual(hErr.listenerCount('hashchange'), 0)
  hErr.mparticle.Rokt.selectPlacements('P31', {}, {})
  assert.strictEqual(hErr.filterCalls('selectPlacements')[1].args.length, 3)

  var errRoutesAfterFail = hErr.filterCalls('reportWrapperRoute').length
  hErr.history.pushState(null, '', '/after-error')
  hErr.window.emit('popstate')
  hErr.window.emit('hashchange')
  hErr.mparticle.configureAutoScreenTracking({ enabled: true })
  assert.strictEqual(hErr.history.pushState, hErr.origPushState)
  assert.strictEqual(hErr.listenerCount('popstate'), 0)
  assert.strictEqual(hErr.filterCalls('reportWrapperRoute').length, errRoutesAfterFail)

  // Re-bind via deviceready and re-enable cleanly emits a fresh key
  hErr.fireDeviceReady()
  assert.strictEqual(hErr.filterCalls('observeAutoScreenEnabled').length, 2)
  hErr.emitEnabled(true)
  assert.notStrictEqual(hErr.history.pushState, hErr.origPushState)
  assert.notStrictEqual(hErr.history.replaceState, hErr.origReplaceState)
  assert.strictEqual(hErr.listenerCount('popstate'), 1)
  assert.strictEqual(hErr.listenerCount('hashchange'), 1)
  var errRoutesAfterReenable = hErr.filterCalls('reportWrapperRoute')
  assert.strictEqual(errRoutesAfterReenable.length, errRoutesAfterFail + 1)
  assert.strictEqual(errRoutesAfterReenable[errRoutesAfterReenable.length - 1].args[0], '/after-error')
  var errKey2 = errRoutesAfterReenable[errRoutesAfterReenable.length - 1].args[1]
  assert.notStrictEqual(errKey2, errKey1)
  hErr.mparticle.Rokt.selectPlacements('P32', {}, {})
  assert.strictEqual(hErr.filterCalls('selectPlacements')[2].args[3], errKey2)

  // 33. Stale outer wrapper retained before observer error stays inert after re-enable
  var hErrOuter = createHarness('https://localhost/start')
  hErrOuter.fireDeviceReady()
  hErrOuter.emitEnabled(true)
  var errPatchedPush = hErrOuter.history.pushState
  var errOuterCalls = 0
  var errOuterPush = function () {
    errOuterCalls++
    return errPatchedPush.apply(this, arguments)
  }
  hErrOuter.history.pushState = errOuterPush
  hErrOuter.emitObserverError('observer failed')
  assert.strictEqual(hErrOuter.history.pushState, errOuterPush)
  assert.strictEqual(hErrOuter.listenerCount('popstate'), 0)
  assert.strictEqual(hErrOuter.listenerCount('hashchange'), 0)
  hErrOuter.mparticle.Rokt.selectPlacements('P33', {}, {})
  assert.strictEqual(hErrOuter.filterCalls('selectPlacements')[0].args.length, 3)
  var errOuterRoutesBefore = hErrOuter.filterCalls('reportWrapperRoute').length
  hErrOuter.history.pushState(null, '', '/after-error-outer')
  assert.strictEqual(errOuterCalls, 1)
  assert.strictEqual(hErrOuter.filterCalls('reportWrapperRoute').length, errOuterRoutesBefore)
  hErrOuter.fireDeviceReady()
  hErrOuter.emitEnabled(true)
  var errOuterRoutesBeforeNav = hErrOuter.filterCalls('reportWrapperRoute').length
  assert.strictEqual(errOuterRoutesBeforeNav, errOuterRoutesBefore + 1)
  hErrOuter.history.pushState(null, '', '/current-after-reenable')
  var errOuterRoutesReenabled = hErrOuter.filterCalls('reportWrapperRoute')
  assert.strictEqual(errOuterRoutesReenabled.length, errOuterRoutesBeforeNav + 1)
  assert.strictEqual(errOuterRoutesReenabled[errOuterRoutesReenabled.length - 1].args[0], '/current-after-reenable')
  var errOuterCountAfterCurrent = errOuterRoutesReenabled.length
  errOuterPush.call(hErrOuter.history, null, '', '/stale-after-error')
  assert.strictEqual(errOuterCalls, 3)
  assert.strictEqual(hErrOuter.filterCalls('reportWrapperRoute').length, errOuterCountAfterCurrent)

  // 34. Persisted pageshow (iOS bfcache restore) emits a fresh routeKey and cleans up on stop
  var hBfc = createHarness('https://localhost/home', 'ios')
  hBfc.fireDeviceReady()
  hBfc.emitEnabled(true)
  assert.strictEqual(hBfc.listenerCount('pageshow'), 1)
  var bfcKey1 = hBfc.filterCalls('reportWrapperRoute')[0].args[1]
  hBfc.window.emit('pageshow', { persisted: false })
  hBfc.window.emit('pageshow')
  hBfc.window.emit('pageshow', null)
  hBfc.window.emit('pageshow', { persisted: 1 })
  hBfc.window.emit('pageshow', { persisted: 'true' })
  assert.strictEqual(hBfc.filterCalls('reportWrapperRoute').length, 1)
  hBfc.mparticle.Rokt.selectPlacements('P34a', {}, {})
  assert.strictEqual(hBfc.filterCalls('selectPlacements')[0].args[3], bfcKey1)

  hBfc.window.emit('pageshow', { persisted: true })
  var bfcRoutes = hBfc.filterCalls('reportWrapperRoute')
  assert.strictEqual(bfcRoutes.length, 2)
  assert.strictEqual(bfcRoutes[1].args[0], '/home')
  var bfcKey2 = bfcRoutes[1].args[1]
  assert.notStrictEqual(bfcKey2, bfcKey1)
  hBfc.mparticle.Rokt.selectPlacements('P34b', {}, {})
  assert.strictEqual(hBfc.filterCalls('selectPlacements')[1].args[3], bfcKey2)

  // Subsequent popstate/hashchange on the restored route deduplicates against it
  hBfc.window.emit('popstate')
  hBfc.window.emit('hashchange')
  assert.strictEqual(hBfc.filterCalls('reportWrapperRoute').length, 2)

  // Re-emitting enabled while active does not register a duplicate pageshow listener
  hBfc.emitEnabled(true)
  assert.strictEqual(hBfc.listenerCount('pageshow'), 1)

  // Stopping removes the exact pageshow listener and ignores later persisted events
  var stalePageShow = hBfc.getListeners('pageshow')[0]
  hBfc.emitEnabled(false)
  assert.strictEqual(hBfc.listenerCount('pageshow'), 0)
  hBfc.emitEnabled(false)
  assert.strictEqual(hBfc.listenerCount('pageshow'), 0)
  var bfcRoutesAfterStop = hBfc.filterCalls('reportWrapperRoute').length
  hBfc.window.emit('pageshow', { persisted: true })
  assert.strictEqual(hBfc.filterCalls('reportWrapperRoute').length, bfcRoutesAfterStop)

  // Re-enabling registers one listener and keeps any retained stale listener inert
  hBfc.emitEnabled(true)
  assert.strictEqual(hBfc.listenerCount('pageshow'), 1)
  var bfcRoutesAfterReenable = hBfc.filterCalls('reportWrapperRoute').length
  stalePageShow({ persisted: true })
  assert.strictEqual(hBfc.filterCalls('reportWrapperRoute').length, bfcRoutesAfterReenable)

  delete global.window
  delete global.document
  console.log('PASS: 34 Cordova route monitor test groups')
}

run()
