package com.mparticle.cordova;

import android.app.Activity;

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
                    keyedCall.run();
                } catch (LinkageError e) {
                    fallbackCall.run();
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
