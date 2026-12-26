'use strict'
/* global window, document */

var cordova = require('cordova')

var isNonBlankString = function (value) {
  return typeof value === 'string' && value.replace(/\u0085/g, '').trim().length > 0
}

var isPlainAttributesObject = function (attributes) {
  return attributes !== null &&
    typeof attributes === 'object' &&
    !Array.isArray(attributes) &&
    typeof attributes.toJSON !== 'function' &&
    Object.prototype.toString.call(attributes) === '[object Object]'
}

var nonBlankRouteKey = function (routeKey) {
  return isNonBlankString(routeKey) ? routeKey : null
}

var routeMonitorSession = Date.now().toString(36)
var routeKeySeq = 0
var routeMonitorGeneration = 0
var currentRouteKey = null
var currentRawRoute = null
var routeMonitorActive = false
var routeMonitorBound = false
var reportingRoute = false
var nativeAutoScreenEnabled = false
var autoScreenConfig = {
  enabled: true,
  nameExtractor: null,
  routeFilter: null
}
var installedPushState = null
var installedReplaceState = null
var savedPushState = null
var savedReplaceState = null
var onPopState = null
var onHashChange = null
var onPageShow = null

var exec = function (action, args) {
  cordova.exec(function (winParam) {},
    function (error) { console.log(error) },
    'MParticle',
    action,
    args)
}

var mparticle = {
  EventType: {
    Navigation: 1,
    Location: 2,
    Search: 3,
    Transaction: 4,
    UserContent: 5,
    UserPreference: 6,
    Social: 7,
    Other: 8
  },

  UserAttributeType: {
    FirstName: '$FirstName',
    LastName: '$LastName',
    Address: '$Address',
    State: '$State',
    City: '$City',
    Zipcode: '$Zip',
    Country: '$Country',
    Age: '$Age',
    Gender: '$Gender',
    MobileNumber: '$Mobile'
  },

  ProductActionType: {
    AddToCart: 1,
    RemoveFromCart: 2,
    Checkout: 3,
    CheckoutOption: 4,
    Click: 5,
    ViewDetail: 6,
    Purchase: 7,
    Refund: 8,
    AddToWishlist: 9,
    RemoveFromWishlist: 10
  },

  PromotionActionType: {
    View: 0,
    Click: 1
  },

  MPATTStatus: {
    NotDetermined: 0,
    Restricted: 1,
    Denied: 2,
    Authorized: 3
  },

  IdentityType: {
    Other: 0,
    CustomerId: 1,
    Facebook: 2,
    Twitter: 3,
    Google: 4,
    Microsoft: 5,
    Yahoo: 6,
    Email: 7,
    Alias: 8,
    FacebookCustomAudienceId: 9,
    Other2: 10,
    Other3: 11,
    Other4: 12,
    Other5: 13,
    Other6: 14,
    Other7: 15,
    Other8: 16,
    Other9: 17,
    Other10: 18,
    MobileNumber: 19,
    PhoneNumber2: 20,
    PhoneNumber3: 21,
    IOSAdvertiserId: 22,
    IOSVendorId: 23,
    PushToken: 24,
    DeviceApplicationStamp: 25
  },

  logEvent: function (eventName, type, attributes) {
    exec('logEvent', [eventName, type, attributes])
  },

  logMPEvent: function (event) {
    exec('logMPEvent', [event])
  },

  logCommerceEvent: function (commerceEvent) {
    exec('logCommerceEvent', [commerceEvent])
  },

  logScreenEvent: function (screenName, attributes) {
    var isIOS = cordova && cordova.platformId === 'ios'
    var willLog = isIOS
      ? (typeof screenName === 'string' && screenName.length > 0)
      : (isNonBlankString(screenName) && isPlainAttributesObject(attributes))
    if (willLog) {
      currentRouteKey = null
      if (routeMonitorActive && typeof window !== 'undefined') {
        var currentParts = routePartsFromLocation(window.location)
        if (currentParts) {
          currentRawRoute = currentParts.raw
        }
      }
    }
    exec('logScreenEvent', [screenName, attributes])
  },

  configureAutoScreenTracking: function (options) {
    var opts = (options && typeof options === 'object') ? options : {}
    if (typeof opts.enabled === 'boolean') {
      autoScreenConfig.enabled = opts.enabled
    }
    var hooksChanged = false
    if (Object.prototype.hasOwnProperty.call(opts, 'nameExtractor')) {
      autoScreenConfig.nameExtractor = typeof opts.nameExtractor === 'function' ? opts.nameExtractor : null
      hooksChanged = true
    }
    if (Object.prototype.hasOwnProperty.call(opts, 'routeFilter')) {
      autoScreenConfig.routeFilter = typeof opts.routeFilter === 'function' ? opts.routeFilter : null
      hooksChanged = true
    }
    if (!autoScreenConfig.enabled) {
      stopRouteMonitor()
    } else if (nativeAutoScreenEnabled && !routeMonitorActive) {
      startRouteMonitor()
    } else if (hooksChanged) {
      currentRawRoute = null
    }
  },

  _reportWrapperRoute: function (screenName, routeKey, attributes) {
    exec('reportWrapperRoute', [screenName, nonBlankRouteKey(routeKey), attributes || null])
  },

  setATTStatus: function (status, timestamp) {
    exec('setATTStatus', [status, timestamp])
  },

  addGDPRConsentState: function (consentState, purpose) {
    exec('addGDPRConsentState', [consentState, purpose])
  },

  removeGDPRConsentState: function (purpose) {
    exec('removeGDPRConsentState', [purpose])
  },

  addCCPAConsentState: function (consentState) {
    exec('addCCPAConsentState', [consentState])
  },

  removeCCPAConsentState: function () {
    exec('removeCCPAConsentState', [])
  },

  Impression: function (impressionListName, products) {
    this.impressionListName = impressionListName
    this.products = products
  },

  Promotion: function (id, name, creative, position) {
    this.id = id
    this.name = name
    this.creative = creative
    this.position = position
  },

  Product: function (name, sku, price, quantity) {
    this.name = name
    this.sku = sku
    this.price = price
    this.quantity = quantity

    this.setBrand = function (brand) {
      this.brand = brand
      return this
    }

    this.setCouponCode = function (couponCode) {
      this.couponCode = couponCode
      return this
    }

    this.setPosition = function (position) {
      this.position = position
      return this
    }

    this.setCategory = function (category) {
      this.category = category
      return this
    }

    this.setVariant = function (variant) {
      this.variant = variant
      return this
    }

    this.setCustomAttributes = function (customAttributes) {
      this.customAttributes = customAttributes
      return this
    }
  },

  TransactionAttributes: function (transactionId) {
    this.transactionId = transactionId

    this.setAffiliation = function (affiliation) {
      this.affiliation = affiliation
      return this
    }

    this.setRevenue = function (revenue) {
      this.revenue = revenue
      return this
    }

    this.setShipping = function (shipping) {
      this.shipping = shipping
      return this
    }

    this.setTax = function (tax) {
      this.tax = tax
      return this
    }

    this.setCouponCode = function (couponCode) {
      this.couponCode = couponCode
      return this
    }
  },

  Event: function () {
    this.setCategory = function (category) {
      this.category = category
      return this
    }
    this.setDuration = function (duration) {
      this.duration = duration
      return this
    }
    this.setEndTime = function (endTime) {
      this.endTime = endTime
      return this
    }
    this.setInfo = function (info) {
      this.info = info
      return this
    }
    this.setName = function (name) {
      this.name = name
      return this
    }
    this.setStartTime = function (startTime) {
      this.startTime = startTime
      return this
    }
    this.setType = function (type) {
      this.type = type
      return this
    }
    this.setShouldUploadEvent = function (shouldUploadEvent) {
      this.shouldUploadEvent = shouldUploadEvent
      return this
    }
    this.setCustomFlags = function (customFlags) {
      this.customFlags = customFlags
      return this
    }
  },

  CommerceEvent: function () {
    this.setTransactionAttributes = function (transactionAttributes) {
      this.transactionAttributes = transactionAttributes
      return this
    }

    this.setProductActionType = function (productActionType) {
      this.productActionType = productActionType
      return this
    }

    this.setPromotionActionType = function (promotionActionType) {
      this.promotionActionType = promotionActionType
      return this
    }

    this.setProducts = function (products) {
      this.products = products
      return this
    }

    this.setPromotions = function (promotions) {
      this.promotions = promotions
      return this
    }

    this.setImpressions = function (impressions) {
      this.impressions = impressions
      return this
    }

    this.setScreenName = function (screenName) {
      this.screenName = screenName
      return this
    }

    this.setCurrency = function (currency) {
      this.currency = currency
      return this
    }

    this.setCustomAttributes = function (customAttributes) {
      this.customAttributes = customAttributes
      return this
    }

    this.setCheckoutOptions = function (checkoutOptions) {
      this.checkoutOptions = checkoutOptions
      return this
    }

    this.setProductActionListName = function (productActionListName) {
      this.productActionListName = productActionListName
      return this
    }

    this.setProductActionListSource = function (productActionListSource) {
      this.productActionListSource = productActionListSource
      return this
    }

    this.setCheckoutStep = function (checkoutStep) {
      this.checkoutStep = checkoutStep
      return this
    }

    this.setNonInteractive = function (nonInteractive) {
      this.nonInteractive = nonInteractive
      return this
    }

    this.setShouldUploadEvent = function (shouldUploadEvent) {
      this.shouldUploadEvent = shouldUploadEvent
      return this
    }
  },

  User: function (userId) {
    this.userId = userId

    this.setUserAttribute = function (key, value) {
      if (value && value.constructor === Array) {
        exec('setUserAttributeArray', [this.userId, key, value])
      } else {
        exec('setUserAttribute', [this.userId, key, value])
      }
    }

    this.setUserAttributeArray = function (key, values) {
      exec('setUserAttributeArray', [this.userId, key, values])
    }

    this.setUserTag = function (tag) {
      exec('setUserTag', [this.userId, tag])
    }

    this.removeUserAttribute = function (key) {
      exec('removeUserAttribute', [this.userId, key])
    }

    this.getUserIdentities = function (completion) {
      cordova.exec(completion,
        function (error) { console.log(error) },
        'MParticle',
        'getUserIdentities',
        [this.userId])
    }
  },

  Identity: function () {
    this.getCurrentUser = function (completion) {
      cordova.exec(completion,
        function (error) { console.log(error) },
        'MParticle',
        'getCurrentUser',
        [])
    }

    this.identify = function (IdentityRequest, completion) {
      cordova.exec(completion,
        function (error) { console.log(error) },
        'MParticle',
        'identify',
        [IdentityRequest])
    }

    this.login = function (IdentityRequest, completion) {
      cordova.exec(completion,
        function (error) { console.log(error) },
        'MParticle',
        'login',
        [IdentityRequest])
    }

    this.logout = function (IdentityRequest, completion) {
      cordova.exec(completion,
        function (error) { console.log(error) },
        'MParticle',
        'logout',
        [IdentityRequest])
    }

    this.modify = function (IdentityRequest, completion) {
      cordova.exec(completion,
        function (error) { console.log(error) },
        'MParticle',
        'modify',
        [IdentityRequest])
    }
  },

  GDPRConsent: function () {
    this.setConsented = function (consented) {
      this.consented = consented
      return this
    }
    this.setDocument = function (document) {
      this.document = document
      return this
    }
    this.setTimestamp = function (timestamp) {
      this.timestamp = timestamp
      return this
    }
    this.setLocation = function (location) {
      this.location = location
      return this
    }
    this.setHardwareId = function (hardwareId) {
      this.hardwareId = hardwareId
      return this
    }
  },

  CCPAConsent: function () {
    this.setConsented = function (consented) {
      this.consented = consented
      return this
    }
    this.setDocument = function (document) {
      this.document = document
      return this
    }
    this.setTimestamp = function (timestamp) {
      this.timestamp = timestamp
      return this
    }
    this.setLocation = function (location) {
      this.location = location
      return this
    }
    this.setHardwareId = function (hardwareId) {
      this.hardwareId = hardwareId
      return this
    }
  },

  Rokt: {
    ColorMode: {
      LIGHT: 'LIGHT',
      DARK: 'DARK',
      SYSTEM: 'SYSTEM'
    },

    validateColorMode: function (colorMode) {
      var validColorModes = Object.values(mparticle.Rokt.ColorMode)
      if (!validColorModes.includes(colorMode)) {
        console.error('Invalid color mode value: ' + colorMode + '. Must be one of: ' + validColorModes.join(', '))
        return mparticle.Rokt.ColorMode.SYSTEM
      }
      return colorMode
    },

    EventType: {
      ShowLoadingIndicator: 'ShowLoadingIndicator',
      HideLoadingIndicator: 'HideLoadingIndicator',
      PlacementReady: 'PlacementReady',
      PlacementInteractive: 'PlacementInteractive',
      PlacementClosed: 'PlacementClosed',
      PlacementCompleted: 'PlacementCompleted',
      PlacementFailure: 'PlacementFailure',
      OfferEngagement: 'OfferEngagement',
      PositiveEngagement: 'PositiveEngagement',
      FirstPositiveEngagement: 'FirstPositiveEngagement',
      InitComplete: 'InitComplete',
      OpenUrl: 'OpenUrl',
      CartItemInstantPurchase: 'CartItemInstantPurchase',
      // iOS only
      EmbeddedSizeChanged: 'EmbeddedSizeChanged',
      CartItemInstantPurchaseInitiated: 'CartItemInstantPurchaseInitiated',
      CartItemInstantPurchaseFailure: 'CartItemInstantPurchaseFailure',
      InstantPurchaseDismissal: 'InstantPurchaseDismissal',
      CartItemDevicePay: 'CartItemDevicePay'
    },

    selectPlacements: function (identifier, attributes, config) {
      var defaultConfig = {
        colorMode: mparticle.Rokt.ColorMode.SYSTEM,
        cacheConfig: {
          cacheDurationInSeconds: 5400,
          cacheAttributes: {}
        },
        edgeToEdgeDisplay: true
      }

      var requestedColorMode = (config && config.colorMode) || defaultConfig.colorMode
      requestedColorMode = mparticle.Rokt.validateColorMode(requestedColorMode)

      var finalConfig = {
        colorMode: {
          value: requestedColorMode
        },
        cacheConfig: {
          cacheDurationInSeconds: (config && config.cacheConfig && config.cacheConfig.cacheDurationInSeconds != null)
            ? config.cacheConfig.cacheDurationInSeconds
            : defaultConfig.cacheConfig.cacheDurationInSeconds,
          cacheAttributes: (config && config.cacheConfig && config.cacheConfig.cacheAttributes) || defaultConfig.cacheConfig.cacheAttributes
        },
        edgeToEdgeDisplay: (config && config.edgeToEdgeDisplay !== undefined) ? config.edgeToEdgeDisplay : defaultConfig.edgeToEdgeDisplay
      }

      if (routeMonitorActive) {
        reportCurrentRoute(false)
      }
      var placementArgs = [identifier, attributes || {}, finalConfig]
      if (currentRouteKey !== null) {
        placementArgs.push(currentRouteKey)
      }
      exec('selectPlacements', placementArgs)
    },

    selectShoppableAds: function (identifier, attributes, config) {
      var finalConfig = null
      if (config) {
        var requestedColorMode = config.colorMode || mparticle.Rokt.ColorMode.SYSTEM
        requestedColorMode = mparticle.Rokt.validateColorMode(requestedColorMode)

        finalConfig = {
          colorMode: {
            value: requestedColorMode
          }
        }

        if (config.cacheConfig) {
          finalConfig.cacheConfig = {
            cacheDurationInSeconds: config.cacheConfig.cacheDurationInSeconds != null
              ? config.cacheConfig.cacheDurationInSeconds
              : 5400,
            cacheAttributes: config.cacheConfig.cacheAttributes || {}
          }
        }
      }

      exec('selectShoppableAds', [identifier, attributes || {}, finalConfig])
    },

    events: function (identifier, onEvent) {
      if (typeof onEvent !== 'function') {
        console.error('mparticle.Rokt.events requires an onEvent callback function')
        return
      }
      cordova.exec(function (event) {
        if (event && typeof event === 'object') {
          onEvent(event)
        }
      }, function (error) {
        console.log(error)
      }, 'MParticle', 'roktEvents', [identifier])
    },

    purchaseFinalized: function (placementId, catalogItemId, success) {
      exec('purchaseFinalized', [placementId, catalogItemId, !!success])
    },

    /**
     * Set the Rokt session id to use for the next select call. Useful when
     * the partner already holds a session id (e.g. from a WebView leg) and
     * wants the native and web legs of the same flow to share it.
     *
     * Empty strings are ignored.
     */
    setSessionId: function (sessionId) {
      exec('setSessionId', [sessionId || ''])
    },

    /**
     * Get the current Rokt session id, e.g. to forward into a WebView leg.
     * The completion callback receives the string id, or `null`/`undefined`
     * if no session is active.
     */
    getSessionId: function (completion) {
      cordova.exec(completion,
        function (error) { console.log(error) },
        'MParticle',
        'getSessionId',
        [])
    },

    /**
     * Forward an incoming deep-link URL to the Rokt SDK so redirect-based
     * payment flows (AfterPay, PayPal, etc.) can resume. Call from your
     * native AppDelegate's `application:openURL:options:` (iOS) — the
     * Cordova bridge accepts a string URL, marshals it to NSURL, and asks
     * the Rokt payment extension(s) to claim it.
     *
     * iOS only; the Android bridge resolves to `false`.
     *
     * The completion callback receives a boolean indicating whether a
     * registered payment extension handled the URL.
     */
    handleURLCallback: function (url, completion) {
      cordova.exec(completion || function () {},
        function (error) { console.log(error) },
        'MParticle',
        'handleURLCallback',
        [url || ''])
    }
  }
}

mparticle.IdentityRequest = function () {
  this.setEmail = function (email) {
    this.email = email
    return this
  }

  this.setUserIdentity = function (userIdentity, identityType) {
    switch (identityType) {
      case mparticle.IdentityType.Other:
        this.other = userIdentity
        break
      case mparticle.IdentityType.CustomerId:
        this.customerId = userIdentity
        break
      case mparticle.IdentityType.Facebook:
        this.facebook = userIdentity
        break
      case mparticle.IdentityType.Twitter:
        this.twitter = userIdentity
        break
      case mparticle.IdentityType.Google:
        this.google = userIdentity
        break
      case mparticle.IdentityType.Microsoft:
        this.microsoft = userIdentity
        break
      case mparticle.IdentityType.Yahoo:
        this.yahoo = userIdentity
        break
      case mparticle.IdentityType.Email:
        this.email = userIdentity
        break
      case mparticle.IdentityType.FacebookCustomAudienceId:
        this.facebookCustom = userIdentity
        break
      case mparticle.IdentityType.Other2:
        this.other2 = userIdentity
        break
      case mparticle.IdentityType.Other3:
        this.other3 = userIdentity
        break
      case mparticle.IdentityType.Other4:
        this.other4 = userIdentity
        break
      case mparticle.IdentityType.Other5:
        this.other5 = userIdentity
        break
      case mparticle.IdentityType.Other6:
        this.other6 = userIdentity
        break
      case mparticle.IdentityType.Other7:
        this.other7 = userIdentity
        break
      case mparticle.IdentityType.Other8:
        this.other8 = userIdentity
        break
      case mparticle.IdentityType.Other9:
        this.other9 = userIdentity
        break
      case mparticle.IdentityType.Other10:
        this.other10 = userIdentity
        break
      case mparticle.IdentityType.MobileNumber:
        this.mobileNumber = userIdentity
        break
      case mparticle.IdentityType.PhoneNumber2:
        this.phoneNumber2 = userIdentity
        break
      case mparticle.IdentityType.PhoneNumber3:
        this.phoneNumber3 = userIdentity
        break
      case mparticle.IdentityType.IOSAdvertiserId:
        this.iosIDFA = userIdentity
        break
      case mparticle.IdentityType.IOSVendorId:
        this.iosIDFV = userIdentity
        break
      case mparticle.IdentityType.PushToken:
        this.pushToken = userIdentity
        break
      case mparticle.IdentityType.DeviceApplicationStamp:
        this.deviceApplicationStamp = userIdentity
        break
    }
    return this
  }
}

mparticle.CommerceEvent.createProductActionEvent = function (productActionType, products, transactionAttributes) {
  return new mparticle.CommerceEvent()
    .setProductActionType(productActionType)
    .setProducts(products)
    .setTransactionAttributes(transactionAttributes)
}

mparticle.CommerceEvent.createPromotionEvent = function (promotionActionType, promotions) {
  return new mparticle.CommerceEvent()
    .setPromotionActionType(promotionActionType)
    .setPromotions(promotions)
}

mparticle.CommerceEvent.createImpressionEvent = function (impressions) {
  return new mparticle.CommerceEvent()
    .setImpressions(impressions)
}

var nextRouteKey = function () {
  return 'cdv-' + routeMonitorSession + '-' + (++routeKeySeq)
}

var ALLOWED_DIGIT_ROUTE_SEGMENTS = {
  v1: true,
  v2: true,
  v3: true,
  v4: true,
  '2fa': true,
  oauth2: true,
  i18n: true
}

var CREDENTIAL_ROUTE_PREFIXES = {
  reset: true,
  password: true,
  'password-reset': true,
  'reset-password': true,
  verify: true,
  token: true,
  tokens: true,
  invite: true,
  magic: true,
  activate: true,
  unsubscribe: true,
  otp: true,
  secret: true,
  nonce: true,
  ticket: true,
  recovery: true,
  recover: true,
  confirm: true
}

var MAX_CUSTOM_SCREEN_NAME_LENGTH = 256

var DIGIT_RE = (function () {
  try {
    return new RegExp('\\p{Nd}', 'u')
  } catch (err) {
    return /\d|[\x80-\uffff]/
  }
})()

var decodeSegment = function (seg) {
  try {
    return decodeURIComponent(seg)
  } catch (err) {
    return null
  }
}

var isSensitiveSegment = function (seg, decoded) {
  if (decoded === null) {
    return true
  }
  var lower = seg.toLowerCase()
  var hasDigit = DIGIT_RE.test(decoded)
  var hasPlus = decoded.indexOf('+') !== -1
  return (
    decoded.indexOf('@') !== -1 ||
    decoded.indexOf('=') !== -1 ||
    decoded.indexOf('~') !== -1 ||
    (hasPlus && (hasDigit || seg.length >= 16)) ||
    (decoded.split('.').length >= 3 && !/\.(?:html?|xhtml)$/i.test(seg)) ||
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(decoded) ||
    (hasDigit && !Object.prototype.hasOwnProperty.call(ALLOWED_DIGIT_ROUTE_SEGMENTS, lower))
  )
}

var sanitizeRoutePath = function (rawPath) {
  if (typeof rawPath !== 'string' || rawPath.length === 0) {
    return null
  }
  var segments = rawPath.split('/')
  var redactRest = false
  for (var i = 0; i < segments.length; i++) {
    var seg = segments[i]
    if (!seg) {
      continue
    }
    if (redactRest) {
      segments[i] = ':id'
      continue
    }
    var decoded = decodeSegment(seg)
    if (decoded === null) {
      segments[i] = ':id'
      continue
    }
    if (Object.prototype.hasOwnProperty.call(CREDENTIAL_ROUTE_PREFIXES, decoded.toLowerCase())) {
      redactRest = true
      continue
    }
    if (isSensitiveSegment(seg, decoded)) {
      segments[i] = ':id'
    }
  }
  return segments.join('/')
}

var sanitizeCustomScreenName = function (customName) {
  return customName
    .replace(/[^\s/]*(?:@|%40)[^\s/]*/gi, ':id')
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ':id')
}

var routePartsFromLocation = function (loc) {
  if (!loc) {
    return null
  }
  var hash = typeof loc.hash === 'string' ? loc.hash : ''
  var pathname = typeof loc.pathname === 'string' ? loc.pathname : ''
  var hashPath = null
  if (hash.indexOf('#!/') === 0) {
    hashPath = hash.slice(2).split('?')[0].split('#')[0]
  } else if (hash.indexOf('#/') === 0) {
    hashPath = hash.slice(1).split('?')[0].split('#')[0]
  }
  if (hashPath && hashPath.length > 0) {
    return { raw: pathname + '#' + hashPath, routePath: hashPath, screenName: sanitizeRoutePath(hashPath) }
  }
  if (pathname.length === 0) {
    return null
  }
  return { raw: pathname, routePath: pathname, screenName: sanitizeRoutePath(pathname) }
}

var reportCurrentRoute = function (force) {
  if (reportingRoute) {
    return
  }
  reportingRoute = true
  try {
    if (!routeMonitorActive || typeof window === 'undefined') {
      return
    }
    var generation = routeMonitorGeneration
    var parts = routePartsFromLocation(window.location)
    if (!parts || !parts.screenName) {
      return
    }
    if (autoScreenConfig.routeFilter) {
      var allow = false
      try {
        allow = autoScreenConfig.routeFilter(parts.routePath) !== false
      } catch (filterErr) {
        allow = false
        currentRawRoute = null
        currentRouteKey = null
        console.log('Auto-screen routeFilter error')
      }
      if (!routeMonitorActive || routeMonitorGeneration !== generation) {
        return
      }
      var afterFilterParts = routePartsFromLocation(window.location)
      if (!afterFilterParts || afterFilterParts.raw !== parts.raw) {
        return
      }
      if (!allow) {
        currentRawRoute = null
        currentRouteKey = null
        return
      }
    }
    if (!force && parts.raw === currentRawRoute) {
      return
    }
    var screenName = parts.screenName
    if (autoScreenConfig.nameExtractor) {
      try {
        var customName = autoScreenConfig.nameExtractor(parts.routePath, parts.screenName)
        if (isNonBlankString(customName) && customName.length <= MAX_CUSTOM_SCREEN_NAME_LENGTH) {
          var redactedCustom = sanitizeCustomScreenName(customName)
          if (isNonBlankString(redactedCustom) && redactedCustom.length <= MAX_CUSTOM_SCREEN_NAME_LENGTH) {
            screenName = redactedCustom
          }
        }
      } catch (extractErr) {
        console.log('Auto-screen nameExtractor error')
      }
      if (!routeMonitorActive || routeMonitorGeneration !== generation) {
        return
      }
      var afterExtractParts = routePartsFromLocation(window.location)
      if (!afterExtractParts || afterExtractParts.raw !== parts.raw) {
        return
      }
    }
    currentRawRoute = parts.raw
    currentRouteKey = nextRouteKey()
    mparticle._reportWrapperRoute(screenName, currentRouteKey)
  } catch (err) {
    currentRawRoute = null
    currentRouteKey = null
    console.log('Auto-screen route monitor error')
  } finally {
    reportingRoute = false
  }
}

var NON_ROUTE_HASH_RE = /^#(?!!?\/)/

var fragmentFromHash = function (hash) {
  if (NON_ROUTE_HASH_RE.test(hash)) {
    return hash
  }
  var idx = hash.indexOf('#', 2)
  return idx !== -1 ? hash.slice(idx) : ''
}

var wrapHistoryMethod = function (origFn, generation, forceWhenUrlProvided) {
  return function () {
    var beforeHash = ''
    if (forceWhenUrlProvided && routeMonitorActive && routeMonitorGeneration === generation) {
      try {
        beforeHash = (typeof window !== 'undefined' && window.location && typeof window.location.hash === 'string')
          ? window.location.hash
          : ''
      } catch (err) {
        beforeHash = null
      }
    }
    var result = origFn.apply(this, arguments)
    if (routeMonitorActive && routeMonitorGeneration === generation) {
      var hasUrl = arguments.length >= 3 && arguments[2] !== null && arguments[2] !== undefined && arguments[2] !== ''
      var shouldForce = false
      if (forceWhenUrlProvided && hasUrl && beforeHash !== null) {
        try {
          var afterHash = (typeof window !== 'undefined' && window.location && typeof window.location.hash === 'string')
            ? window.location.hash
            : ''
          shouldForce = fragmentFromHash(beforeHash) === fragmentFromHash(afterHash)
        } catch (err) {
          shouldForce = false
        }
      }
      reportCurrentRoute(shouldForce)
    }
    return result
  }
}

var startRouteMonitor = function () {
  if (typeof window === 'undefined' || !autoScreenConfig.enabled) {
    return
  }
  if (routeMonitorActive) {
    reportCurrentRoute(true)
    return
  }
  routeMonitorActive = true
  var generation = ++routeMonitorGeneration
  var historyObj = window.history
  if (historyObj && typeof historyObj.pushState === 'function') {
    try {
      savedPushState = historyObj.pushState
      installedPushState = wrapHistoryMethod(savedPushState, generation, true)
      historyObj.pushState = installedPushState
    } catch (err) {
      console.log(err)
      savedPushState = null
      installedPushState = null
    }
  }
  if (historyObj && typeof historyObj.replaceState === 'function') {
    try {
      savedReplaceState = historyObj.replaceState
      installedReplaceState = wrapHistoryMethod(savedReplaceState, generation, false)
      historyObj.replaceState = installedReplaceState
    } catch (err) {
      console.log(err)
      savedReplaceState = null
      installedReplaceState = null
    }
  }
  onPopState = function () {
    if (routeMonitorActive && routeMonitorGeneration === generation) {
      reportCurrentRoute(false)
    }
  }
  onHashChange = function () {
    if (routeMonitorActive && routeMonitorGeneration === generation) {
      reportCurrentRoute(false)
    }
  }
  onPageShow = function (event) {
    if (event && event.persisted === true && routeMonitorActive && routeMonitorGeneration === generation) {
      reportCurrentRoute(true)
    }
  }
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('popstate', onPopState)
    window.addEventListener('hashchange', onHashChange)
    window.addEventListener('pageshow', onPageShow)
  }
  reportCurrentRoute(true)
}

var stopRouteMonitor = function () {
  var wasActive = routeMonitorActive
  routeMonitorActive = false
  routeMonitorGeneration++
  currentRouteKey = null
  currentRawRoute = null
  if (!wasActive || typeof window === 'undefined') {
    return
  }
  var historyObj = window.history
  if (historyObj) {
    if (installedPushState && historyObj.pushState === installedPushState) {
      try {
        historyObj.pushState = savedPushState
      } catch (err) {
        console.log(err)
      }
    }
    if (installedReplaceState && historyObj.replaceState === installedReplaceState) {
      try {
        historyObj.replaceState = savedReplaceState
      } catch (err) {
        console.log(err)
      }
    }
  }
  if (typeof window.removeEventListener === 'function') {
    if (onPopState) {
      window.removeEventListener('popstate', onPopState)
    }
    if (onHashChange) {
      window.removeEventListener('hashchange', onHashChange)
    }
    if (onPageShow) {
      window.removeEventListener('pageshow', onPageShow)
    }
  }
  installedPushState = null
  installedReplaceState = null
  savedPushState = null
  savedReplaceState = null
  onPopState = null
  onHashChange = null
  onPageShow = null
}

var initAutoScreenObserver = function () {
  if (routeMonitorBound) {
    return
  }
  routeMonitorBound = true
  cordova.exec(function (enabled) {
    nativeAutoScreenEnabled = enabled === true
    if (nativeAutoScreenEnabled) {
      startRouteMonitor()
    } else {
      stopRouteMonitor()
    }
  }, function (error) {
    routeMonitorBound = false
    nativeAutoScreenEnabled = false
    stopRouteMonitor()
    console.log(error)
  }, 'MParticle', 'observeAutoScreenEnabled', [])
}

if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('deviceready', initAutoScreenObserver, false)
}

module.exports = mparticle
