package com.mparticle.cordova;

import android.app.Activity;

import com.mparticle.internal.Logger;

import org.apache.cordova.CallbackContext;
import org.apache.cordova.CordovaInterface;

final class RoktKitAvailability {
    static final String REQUIRED_MESSAGE =
        "Rokt is unavailable. Install @mparticle/cordova-rokt-kit to enable Rokt APIs.";

    private static final String ROKT_EMBEDDED_VIEW_CLASS = "com.mparticle.kits.RoktEmbeddedView";

    private RoktKitAvailability() {
    }

    static boolean isAvailable() {
        try {
            Class.forName(ROKT_EMBEDDED_VIEW_CLASS);
            return true;
        } catch (ClassNotFoundException e) {
            return false;
        } catch (LinkageError e) {
            return false;
        }
    }

    static RoktPluginDelegate createDelegate(final CordovaInterface cordova) {
        if (!isAvailable()) {
            return null;
        }
        return new RoktBridge(cordova);
    }

    static String nonBlankRouteKey(final Object rawRouteKey) {
        if (!(rawRouteKey instanceof String)) {
            return null;
        }
        final String routeKey = (String) rawRouteKey;
        for (int i = 0; i < routeKey.length(); i++) {
            final char c = routeKey.charAt(i);
            if (!Character.isWhitespace(c) && !Character.isSpaceChar(c) && c != '\u0085' && c != '\uFEFF') {
                return routeKey;
            }
        }
        return null;
    }

    static void dispatchKeyedSelectPlacements(
        final Activity hostActivity,
        final CallbackContext callbackContext,
        final Runnable keyedCall,
        final Runnable fallbackCall
    ) {
        final Runnable work = new Runnable() {
            @Override
            public void run() {
                try {
                    try {
                        keyedCall.run();
                    } catch (LinkageError e) {
                        fallbackCall.run();
                    }
                } catch (RuntimeException e) {
                    Logger.warning(e, "Failed to dispatch keyed selectPlacements");
                    callbackContext.error(e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
                    return;
                }
                callbackContext.success();
            }
        };
        if (hostActivity != null) {
            hostActivity.runOnUiThread(work);
        } else {
            work.run();
        }
    }
}
