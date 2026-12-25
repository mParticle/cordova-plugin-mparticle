package com.mparticle.cordova;

import android.app.Activity;
import android.util.Log;

import com.mparticle.MPEvent;
import com.mparticle.MParticle;
import com.mparticle.WrapperSdk;
import com.mparticle.commerce.CommerceEvent;
import com.mparticle.commerce.Impression;
import com.mparticle.commerce.Product;
import com.mparticle.commerce.TransactionAttributes;
import com.mparticle.commerce.Promotion;
import com.mparticle.consent.CCPAConsent;
import com.mparticle.consent.ConsentState;
import com.mparticle.consent.GDPRConsent;
import com.mparticle.identity.*;
import com.mparticle.internal.Logger;

import org.apache.cordova.CallbackContext;
import org.apache.cordova.CordovaPlugin;
import org.apache.cordova.PluginResult;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Dictionary;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

import static android.R.attr.type;

public class MParticleCordovaPlugin extends CordovaPlugin {

    private final static String LOG_TAG = "MParticleCordovaPlugin";

    // Rewritten by the release workflow; keep in step with plugin/package.json.
    static final String WRAPPER_SDK_VERSION = "5.0.3";

    private RoktPluginDelegate roktDelegate;
    private boolean roktDelegateInitialized;

    private static final long AUTO_SCREEN_REBIND_INITIAL_DELAY_MS = 1000L;
    private static final long AUTO_SCREEN_REBIND_MAX_DELAY_MS = 30000L;

    private final Object autoScreenObserverLock = new Object();
    private CallbackContext autoScreenObserverCallback;
    private MParticle autoScreenObserverInstance;
    private MParticle.AutoScreenEnabledListener autoScreenObserverListener;
    private boolean autoScreenObserverNeedsResync;
    private boolean autoScreenObserverFailureNotified;
    private long autoScreenRebindBackoffMs;
    private int autoScreenRebindGeneration;
    private boolean autoScreenRebindRetryPending;
    private ScheduledExecutorService autoScreenRebindExecutor;
    private ScheduledFuture<?> autoScreenRebindRetryFuture;

    @Override
    protected void pluginInitialize() {
        MParticle instance = MParticle.getInstance();
        if (instance != null) {
            instance.setWrapperSdk(WrapperSdk.WrapperSdkCordova, WRAPPER_SDK_VERSION);
        }
    }

    public boolean execute(String action, final JSONArray args, final CallbackContext callbackContext) throws JSONException {
        if (!action.equals("observeAutoScreenEnabled")) {
            rebindAutoScreenListenerIfNeeded();
        }

        if (action.equals("logEvent")) {
            logEvent(args);
        } else if (action.equals("logMPEvent")) {
            logMPEvent(args);
            callbackContext.sendPluginResult(new PluginResult(PluginResult.Status.OK));
            return true;
        } else if (action.equals("logCommerceEvent")) {
            logCommerceEvent(args);
        } else if (action.equals("logScreenEvent")) {
            logScreenEvent(args);
        } else if (action.equals("reportWrapperRoute")) {
            reportWrapperRoute(args, callbackContext);
            return true;
        } else if (action.equals("observeAutoScreenEnabled")) {
            observeAutoScreenEnabled(callbackContext);
            return true;
        } else if (action.equals("setUserAttribute")) {
            setUserAttribute(args);
        } else if (action.equals("setUserAttributeArray")) {
            setUserAttributeArray(args);
        } else if (action.equals("setUserTag")) {
            setUserTag(args);
        } else if (action.equals("removeUserAttribute")) {
            removeUserAttribute(args);
        } else if (action.equals("identify")) {
            identify(args, callbackContext);
            return true;
        } else if (action.equals("login")) {
            login(args, callbackContext);
            return true;
        } else if (action.equals("logout")) {
            logout(args, callbackContext);
            return true;
        } else if (action.equals("modify")) {
            modify(args, callbackContext);
            return true;
        } else if (action.equals("getCurrentUser")) {
            getCurrentUser(args, callbackContext);
            return true;
        } else if (action.equals("getUserIdentities")) {
            getUserIdentities(args, callbackContext);
            return true;
        } else if (action.equals("addGDPRConsentState")) {
            try {
                addGDPRConsentState(args);
            } catch (ParseException e) {
                Logger.warning(e, "failed to add GDPRConsentState");
            }
            return true;
        } else if (action.equals("removeGDPRConsentState")) {
            removeGDPRConsentState(args);
            return true;
        } else if (action.equals("addCCPAConsentState")) {
            try {
                addCCPAConsentState(args);
            } catch (ParseException e) {
                Logger.warning(e, "failed to add CCPAConsentState");
            }
            return true;
        } else if (action.equals("removeCCPAConsentState")) {
            removeCCPAConsentState(args);
            return true;
        } else if (action.equals("selectPlacements")) {
            return executeRoktAction(callbackContext, delegate -> delegate.selectPlacements(args, callbackContext));
        } else if (action.equals("selectShoppableAds")) {
            return executeRoktAction(callbackContext, delegate -> delegate.selectShoppableAds(args, callbackContext));
        } else if (action.equals("purchaseFinalized")) {
            return executeRoktAction(callbackContext, delegate -> delegate.purchaseFinalized(args, callbackContext));
        } else if (action.equals("setSessionId")) {
            return executeRoktAction(callbackContext, delegate -> delegate.setSessionId(args, callbackContext));
        } else if (action.equals("getSessionId")) {
            return executeRoktAction(callbackContext, delegate -> delegate.getSessionId(callbackContext));
        } else if (action.equals("handleURLCallback")) {
            // iOS-only; Android resolves to false without requiring the Rokt kit.
            callbackContext.sendPluginResult(new PluginResult(PluginResult.Status.OK, false));
            return true;
        } else if (action.equals("roktEvents")) {
            return executeRoktAction(callbackContext, delegate -> delegate.roktEvents(args, callbackContext));
        } else {
            return false;
        }

        callbackContext.sendPluginResult(new PluginResult(PluginResult.Status.OK, args.getString(0)));
        return true;
    }

    Activity getHostActivity() {
        return cordova != null ? cordova.getActivity() : null;
    }

    RoktPluginDelegate createRoktDelegate() {
        return RoktKitAvailability.createDelegate(cordova);
    }

    private RoktPluginDelegate getRoktDelegate() {
        if (!roktDelegateInitialized) {
            roktDelegate = createRoktDelegate();
            roktDelegateInitialized = true;
        }
        return roktDelegate;
    }

    private interface RoktAction {
        void run(RoktPluginDelegate delegate) throws JSONException;
    }

    private boolean executeRoktAction(CallbackContext callbackContext, RoktAction action) throws JSONException {
        RoktPluginDelegate delegate = getRoktDelegate();
        if (delegate == null) {
            callbackContext.error(RoktKitAvailability.REQUIRED_MESSAGE);
            return true;
        }
        action.run(delegate);
        return true;
    }

    @Override
    public void onResume(boolean multitasking) {
        super.onResume(multitasking);
        rebindAutoScreenListenerIfNeeded();
    }

    @Override
    public void onReset() {
        releaseAutoScreenObserver();
        super.onReset();
    }

    @Override
    public void onDestroy() {
        try {
            releaseAutoScreenObserver();
        } finally {
            shutdownAutoScreenRebindExecutor();
        }
        if (roktDelegate != null) {
            roktDelegate.onDestroy();
            roktDelegate = null;
        }
        super.onDestroy();
    }

    public void logEvent(final JSONArray args) throws JSONException {
        final String name = args.getString(0);
        int type = args.getInt(1);
        JSONObject attributesMap = args.getJSONObject(2);
        Map<String, String> attributes = ConvertStringMap(attributesMap);
        MParticle.EventType eventType = ConvertEventType(type);

        MPEvent event = new MPEvent.Builder(name, eventType)
                .customAttributes(attributes)
                .build();

        MParticle.getInstance().logEvent(event);
    }

    public void logMPEvent(final JSONArray args) throws JSONException {
        final JSONObject map = args.getJSONObject(0);
        if (map != null) {
            MPEvent event = ConvertMPEvent(map);
            if (event != null) {
                MParticle.getInstance().logEvent(event);
            }
        }
    }

    public void logCommerceEvent(final JSONArray args) throws JSONException {
        final JSONObject map = args.getJSONObject(0);
        if (map != null) {
            CommerceEvent commerceEvent = ConvertCommerceEvent(map);
            MParticle.getInstance().logEvent(commerceEvent);
        }
    }

    public void logScreenEvent(final JSONArray args) throws JSONException {
        final String event = args.getString(0);
        final JSONObject attributesMap = args.getJSONObject(1);
        Map<String, String> attributes = ConvertStringMap(attributesMap);

        MParticle.getInstance().logScreen(event, attributes);
    }

    public void reportWrapperRoute(final JSONArray args, final CallbackContext callbackContext) throws JSONException {
        final Object rawScreenName = args.length() > 0 ? args.opt(0) : null;
        final Object rawRouteKey = args.length() > 1 ? args.opt(1) : null;
        final String screenName = rawScreenName instanceof String ? (String) rawScreenName : null;
        final String routeKey = RoktKitAvailability.nonBlankRouteKey(rawRouteKey);
        final JSONObject attributesMap = args.length() > 2 && !args.isNull(2) ? args.optJSONObject(2) : null;
        final Map<String, String> attributes = attributesMap != null ? ConvertStringMap(attributesMap) : null;
        final Activity hostActivity = getHostActivity();

        if (hostActivity != null) {
            final MParticle instance = MParticle.getInstance();
            if (instance != null) {
                hostActivity.runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        MParticle.Internal internal = instance.Internal();
                        if (internal != null) {
                            internal.reportWrapperRoute(screenName, routeKey, attributes, hostActivity);
                        }
                    }
                });
            }
        }
        callbackContext.sendPluginResult(new PluginResult(PluginResult.Status.OK));
    }

    public void observeAutoScreenEnabled(final CallbackContext callbackContext) {
        synchronized (autoScreenObserverLock) {
            releaseAutoScreenObserverLocked();
            autoScreenObserverCallback = callbackContext;
            try {
                bindAutoScreenListenerLocked(MParticle.getInstance(), true);
            } catch (RuntimeException e) {
                autoScreenObserverCallback = null;
                Logger.warning(e, "Failed to register AutoScreenEnabledListener");
                callbackContext.error(e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName());
            }
        }
    }

    void rebindAutoScreenListenerIfNeeded() {
        synchronized (autoScreenObserverLock) {
            rebindAutoScreenListenerLocked();
        }
    }

    void runScheduledAutoScreenRebind(int generation) {
        synchronized (autoScreenObserverLock) {
            if (generation != autoScreenRebindGeneration) {
                return;
            }
            autoScreenRebindRetryPending = false;
            autoScreenRebindRetryFuture = null;
            rebindAutoScreenListenerLocked();
        }
    }

    private void rebindAutoScreenListenerLocked() {
        if (autoScreenObserverCallback == null) {
            return;
        }
        try {
            boolean boundLiveInstance = bindAutoScreenListenerLocked(MParticle.getInstance(), false);
            if (boundLiveInstance) {
                autoScreenObserverNeedsResync = false;
                autoScreenObserverFailureNotified = false;
                cancelAutoScreenRebindRetryLocked();
            } else {
                autoScreenObserverFailureNotified = true;
                if (autoScreenObserverNeedsResync) {
                    scheduleNextAutoScreenRebindRetryLocked();
                }
            }
        } catch (RuntimeException e) {
            Logger.warning(e, "Failed to re-register AutoScreenEnabledListener");
            autoScreenObserverNeedsResync = true;
            if (!autoScreenObserverFailureNotified) {
                try {
                    sendAutoScreenStateLocked(false, autoScreenObserverCallback);
                    autoScreenObserverFailureNotified = true;
                } catch (RuntimeException sendError) {
                    Logger.warning(sendError, "Failed to send disabled AutoScreenEnabledListener state");
                }
            }
            scheduleNextAutoScreenRebindRetryLocked();
        }
    }

    private void scheduleNextAutoScreenRebindRetryLocked() {
        if (autoScreenObserverCallback == null || autoScreenRebindRetryPending) {
            return;
        }
        long delayMs = autoScreenRebindBackoffMs == 0L
                ? AUTO_SCREEN_REBIND_INITIAL_DELAY_MS
                : Math.min(autoScreenRebindBackoffMs * 2L, AUTO_SCREEN_REBIND_MAX_DELAY_MS);
        autoScreenRebindBackoffMs = delayMs;
        autoScreenRebindRetryPending = true;
        try {
            scheduleAutoScreenRebindRetryLocked(autoScreenRebindGeneration, delayMs);
        } catch (RuntimeException e) {
            autoScreenRebindRetryPending = false;
            Logger.warning(e, "Failed to schedule AutoScreenEnabledListener rebind retry");
        }
    }

    void scheduleAutoScreenRebindRetryLocked(final int generation, long delayMs) {
        ScheduledExecutorService executor = getAutoScreenRebindExecutorLocked();
        autoScreenRebindRetryFuture = executor.schedule(new Runnable() {
            @Override
            public void run() {
                runScheduledAutoScreenRebind(generation);
            }
        }, delayMs, TimeUnit.MILLISECONDS);
    }

    private void cancelAutoScreenRebindRetryLocked() {
        autoScreenRebindGeneration++;
        autoScreenRebindBackoffMs = 0L;
        autoScreenRebindRetryPending = false;
        if (autoScreenRebindRetryFuture != null) {
            autoScreenRebindRetryFuture.cancel(false);
            autoScreenRebindRetryFuture = null;
        }
    }

    private ScheduledExecutorService getAutoScreenRebindExecutorLocked() {
        if (autoScreenRebindExecutor == null || autoScreenRebindExecutor.isShutdown()) {
            autoScreenRebindExecutor = Executors.newSingleThreadScheduledExecutor(new ThreadFactory() {
                @Override
                public Thread newThread(Runnable runnable) {
                    Thread thread = new Thread(runnable, "mparticle-autoscreen-rebind");
                    thread.setDaemon(true);
                    return thread;
                }
            });
        }
        return autoScreenRebindExecutor;
    }

    private void shutdownAutoScreenRebindExecutor() {
        ScheduledExecutorService executor;
        synchronized (autoScreenObserverLock) {
            executor = autoScreenRebindExecutor;
            autoScreenRebindExecutor = null;
        }
        if (executor != null) {
            executor.shutdownNow();
        }
    }

    private void releaseAutoScreenObserver() {
        synchronized (autoScreenObserverLock) {
            releaseAutoScreenObserverLocked();
        }
    }

    private void releaseAutoScreenObserverLocked() {
        cancelAutoScreenRebindRetryLocked();
        autoScreenObserverNeedsResync = false;
        autoScreenObserverFailureNotified = false;
        detachAutoScreenListenerLocked();
        CallbackContext callback = autoScreenObserverCallback;
        autoScreenObserverCallback = null;
        if (callback != null) {
            PluginResult release = new PluginResult(PluginResult.Status.NO_RESULT);
            release.setKeepCallback(false);
            callback.sendPluginResult(release);
        }
    }

    private void detachAutoScreenListenerLocked() {
        MParticle oldInstance = autoScreenObserverInstance;
        MParticle.AutoScreenEnabledListener oldListener = autoScreenObserverListener;
        autoScreenObserverInstance = null;
        autoScreenObserverListener = null;
        if (oldInstance != null && oldListener != null) {
            try {
                MParticle.Internal oldInternal = oldInstance.Internal();
                if (oldInternal != null) {
                    oldInternal.removeAutoScreenEnabledListener(oldListener);
                }
            } catch (RuntimeException e) {
                Logger.warning(e, "Failed to remove AutoScreenEnabledListener");
            }
        }
    }

    private boolean bindAutoScreenListenerLocked(final MParticle currentInstance, boolean forceSend) {
        final MParticle.Internal currentInternal = currentInstance != null ? currentInstance.Internal() : null;
        final MParticle targetInstance = currentInternal != null ? currentInstance : null;

        if (targetInstance == autoScreenObserverInstance && (targetInstance != null || !forceSend)) {
            if (forceSend || autoScreenObserverNeedsResync) {
                if (targetInstance != null) {
                    sendCurrentAutoScreenStateLocked(targetInstance, autoScreenObserverCallback);
                } else if (!autoScreenObserverFailureNotified) {
                    sendAutoScreenStateLocked(false, autoScreenObserverCallback);
                }
            }
            return targetInstance != null;
        }

        detachAutoScreenListenerLocked();

        if (targetInstance == null) {
            if (forceSend || !autoScreenObserverFailureNotified) {
                sendAutoScreenStateLocked(false, autoScreenObserverCallback);
            }
            return false;
        }

        final MParticle.AutoScreenEnabledListener listener = new MParticle.AutoScreenEnabledListener() {
            @Override
            public void onAutoScreenEnabledChanged(boolean enabled) {
                synchronized (autoScreenObserverLock) {
                    if (autoScreenObserverListener != this || autoScreenObserverCallback == null) {
                        return;
                    }
                    sendCurrentAutoScreenStateLocked(targetInstance, autoScreenObserverCallback);
                    autoScreenObserverNeedsResync = false;
                    autoScreenObserverFailureNotified = false;
                    cancelAutoScreenRebindRetryLocked();
                }
            }
        };

        autoScreenObserverInstance = targetInstance;
        autoScreenObserverListener = listener;
        try {
            currentInternal.addAutoScreenEnabledListener(listener);
            sendCurrentAutoScreenStateLocked(targetInstance, autoScreenObserverCallback);
            return true;
        } catch (RuntimeException e) {
            detachAutoScreenListenerLocked();
            throw e;
        }
    }

    private void sendCurrentAutoScreenStateLocked(MParticle instance, CallbackContext callback) {
        MParticle.Internal internal = instance != null ? instance.Internal() : null;
        boolean active = internal != null && internal.isAutoScreenTrackingActive();
        sendAutoScreenStateLocked(active, callback);
    }

    private void sendAutoScreenStateLocked(boolean active, CallbackContext callback) {
        if (callback == null) {
            return;
        }
        PluginResult result = new PluginResult(PluginResult.Status.OK, active);
        result.setKeepCallback(true);
        callback.sendPluginResult(result);
    }

    public void setUserAttribute(final JSONArray args) throws JSONException {
        final String userId = args.getString(0);
        final String userAttribute = args.getString(1);
        final String value = args.getString(2);
        MParticleUser selectedUser = MParticle.getInstance().Identity().getUser(Long.parseLong(userId));

        if (selectedUser != null) {
            selectedUser.setUserAttribute(userAttribute, value);
        }
    }

    public void setUserAttributeArray(final JSONArray args) throws JSONException {
        final String userId = args.getString(0);
        final String key = args.getString(1);
        final JSONArray values = args.getJSONArray(2);
        MParticleUser selectedUser = MParticle.getInstance().Identity().getUser(Long.parseLong(userId));

        if (selectedUser != null && values != null) {
            List<String> list = new ArrayList<String>();
            for (int i = 0; i < values.length(); ++i) {
                list.add(values.getString(i));
            }
            selectedUser.setUserAttributeList(key, list);
        }
    }

    public void setUserTag(final JSONArray args) throws JSONException {
        final String userId = args.getString(0);
        final String tag = args.getString(1);
        MParticleUser selectedUser = MParticle.getInstance().Identity().getUser(Long.parseLong(userId));

        if (selectedUser != null) {
            selectedUser.setUserTag(tag);
        }
    }

    public void removeUserAttribute(final JSONArray args) throws JSONException {
        final String userId = args.getString(0);
        final String key = args.getString(1);
        MParticleUser selectedUser = MParticle.getInstance().Identity().getUser(Long.parseLong(userId));

        if (selectedUser != null) {
            selectedUser.removeUserAttribute(key);
        }
    }

    public void identify(final JSONArray args, final CallbackContext callbackContext) throws JSONException {
        final JSONObject map = args.getJSONObject(0);
        if (map != null) {
            IdentityApiRequest request = ConvertIdentityAPIRequest(map);
            MParticle.getInstance().Identity().identify(request)
                    .addFailureListener(new TaskFailureListener() {
                        @Override
                        public void onFailure(IdentityHttpResponse identityHttpResponse) {
                            final JSONObject cordovaError = new JSONObject();

                            try {
                                cordovaError.put("httpCode", identityHttpResponse.getHttpCode());
                            } catch (JSONException e) {
                                e.printStackTrace();
                            }
                            try {
                                cordovaError.put("message", identityHttpResponse.toString());
                            } catch (JSONException e) {
                                e.printStackTrace();
                            }

                            PluginResult pluginResult = new PluginResult(PluginResult.Status.ERROR, cordovaError);
                            callbackContext.sendPluginResult(pluginResult);
                        }
                    })
                    .addSuccessListener(new TaskSuccessListener() {
                        @Override
                        public void onSuccess(IdentityApiResult identityApiResult) {
                            MParticleUser user = identityApiResult.getUser();
                            String userID = Long.toString(user.getId());

                            PluginResult pluginResult = new PluginResult(PluginResult.Status.OK, userID);
                            callbackContext.sendPluginResult(pluginResult);
                        }
                    });
        }
    }

    public void login(final JSONArray args, final CallbackContext callbackContext) throws JSONException {
        final JSONObject map = args.getJSONObject(0);
        if (map != null) {
            IdentityApiRequest request = ConvertIdentityAPIRequest(map);
            MParticle.getInstance().Identity().login(request)
                    .addFailureListener(new TaskFailureListener() {
                        @Override
                        public void onFailure(IdentityHttpResponse identityHttpResponse) {
                            final JSONObject cordovaError = new JSONObject();

                            try {
                                cordovaError.put("httpCode", identityHttpResponse.getHttpCode());
                            } catch (JSONException e) {
                                e.printStackTrace();
                            }
                            try {
                                cordovaError.put("message", identityHttpResponse.toString());
                            } catch (JSONException e) {
                                e.printStackTrace();
                            }

                            PluginResult pluginResult = new PluginResult(PluginResult.Status.ERROR, cordovaError);
                            callbackContext.sendPluginResult(pluginResult);
                        }
                    })
                    .addSuccessListener(new TaskSuccessListener() {
                        @Override
                        public void onSuccess(IdentityApiResult identityApiResult) {
                            MParticleUser user = identityApiResult.getUser();
                            String userID = Long.toString(user.getId());

                            PluginResult pluginResult = new PluginResult(PluginResult.Status.OK, userID);
                            callbackContext.sendPluginResult(pluginResult);
                        }
                    });
        }
    }

    public void logout(final JSONArray args, final CallbackContext callbackContext) throws JSONException {
        final JSONObject map = args.getJSONObject(0);
        if (map != null) {
            IdentityApiRequest request = ConvertIdentityAPIRequest(map);
            MParticle.getInstance().Identity().logout(request)
                    .addFailureListener(new TaskFailureListener() {
                        @Override
                        public void onFailure(IdentityHttpResponse identityHttpResponse) {
                            final JSONObject cordovaError = new JSONObject();

                            try {
                                cordovaError.put("httpCode", identityHttpResponse.getHttpCode());
                            } catch (JSONException e) {
                                e.printStackTrace();
                            }
                            try {
                                cordovaError.put("message", identityHttpResponse.toString());
                            } catch (JSONException e) {
                                e.printStackTrace();
                            }

                            PluginResult pluginResult = new PluginResult(PluginResult.Status.ERROR, cordovaError);
                            callbackContext.sendPluginResult(pluginResult);
                        }
                    })
                    .addSuccessListener(new TaskSuccessListener() {
                        @Override
                        public void onSuccess(IdentityApiResult identityApiResult) {
                            MParticleUser user = identityApiResult.getUser();
                            String userID = Long.toString(user.getId());

                            PluginResult pluginResult = new PluginResult(PluginResult.Status.OK, userID);
                            callbackContext.sendPluginResult(pluginResult);
                        }
                    });
        }
    }

    public void modify(final JSONArray args, final CallbackContext callbackContext) throws JSONException {
        final JSONObject map = args.getJSONObject(0);
        if (map != null) {
            IdentityApiRequest request = ConvertIdentityAPIRequest(map);
            MParticle.getInstance().Identity().modify(request)
                    .addFailureListener(new TaskFailureListener() {
                        @Override
                        public void onFailure(IdentityHttpResponse identityHttpResponse) {
                            final JSONObject cordovaError = new JSONObject();

                            try {
                                cordovaError.put("httpCode", identityHttpResponse.getHttpCode());
                            } catch (JSONException e) {
                                e.printStackTrace();
                            }
                            try {
                                cordovaError.put("message", identityHttpResponse.toString());
                            } catch (JSONException e) {
                                e.printStackTrace();
                            }

                            PluginResult pluginResult = new PluginResult(PluginResult.Status.ERROR, cordovaError);
                            callbackContext.sendPluginResult(pluginResult);
                        }
                    })
                    .addSuccessListener(new TaskSuccessListener() {
                        @Override
                        public void onSuccess(IdentityApiResult identityApiResult) {
                            MParticleUser user = identityApiResult.getUser();
                            String userID = Long.toString(user.getId());

                            PluginResult pluginResult = new PluginResult(PluginResult.Status.OK, userID);
                            callbackContext.sendPluginResult(pluginResult);
                        }
                    });
        }
    }

    public void getCurrentUser(final JSONArray args, final CallbackContext callbackContext) throws JSONException {
        MParticleUser user = MParticle.getInstance().Identity().getCurrentUser();
        if (user != null) {
            String userID = Long.toString(user.getId());
            PluginResult pluginResult = new PluginResult(PluginResult.Status.OK, userID);
            callbackContext.sendPluginResult(pluginResult);
        }
    }

    public void getUserIdentities(final JSONArray args, final CallbackContext callbackContext) throws JSONException {
        String userId = args.getString(0);
        MParticleUser selectedUser = MParticle.getInstance().Identity().getUser(Long.parseLong(userId));
        JSONObject userIdentities = new JSONObject(ConvertFromUserIdentities(selectedUser.getUserIdentities()));

        PluginResult pluginResult = new PluginResult(PluginResult.Status.OK, userIdentities);
        callbackContext.sendPluginResult(pluginResult);
    }

    public void addGDPRConsentState(final JSONArray args) throws JSONException, ParseException {
        MParticleUser user = MParticle.getInstance().Identity().getCurrentUser();
        final JSONObject map = args.getJSONObject(0);
        String purpose = args.getString(1);
        if (user != null && map != null && purpose != null) {
            GDPRConsent newConsent = ConvertGDPRConsent(map);
            ConsentState state = ConsentState.withConsentState(user.getConsentState())
            .addGDPRConsentState(purpose, newConsent)
            .build();

            user.setConsentState(state);
        }
    }

    public void removeGDPRConsentState(final JSONArray state) throws JSONException {
        MParticleUser user = MParticle.getInstance().Identity().getCurrentUser();
        String purpose = state.getString(0);
        if (user != null && purpose != null) {
            ConsentState updatedState = ConsentState.withConsentState(user.getConsentState())
            .removeGDPRConsentState(purpose)
            .build();

            user.setConsentState(updatedState);
        }
    }

    public void addCCPAConsentState(final JSONArray args) throws JSONException, ParseException {
        MParticleUser user = MParticle.getInstance().Identity().getCurrentUser();
        final JSONObject map = args.getJSONObject(0);
        if (user != null && map != null) {
            CCPAConsent newConsent = ConvertCCPAConsent(map);
            ConsentState state = ConsentState.withConsentState(user.getConsentState())
            .setCCPAConsentState(newConsent)
            .build();
            
            user.setConsentState(state);
        }
    }

    public void removeCCPAConsentState(final JSONArray state) throws JSONException {
        MParticleUser user = MParticle.getInstance().Identity().getCurrentUser();
        if (user != null) {
            ConsentState updatedState = ConsentState.withConsentState(user.getConsentState())
            .removeCCPAConsentState()
            .build();

            user.setConsentState(updatedState);
        }
    }

    private static IdentityApiRequest ConvertIdentityAPIRequest(JSONObject map) throws JSONException {
        IdentityApiRequest.Builder identityRequest = IdentityApiRequest.withEmptyUser();

        Map<MParticle.IdentityType, String> userIdentities = ConvertUserIdentities(map);
        identityRequest.userIdentities(userIdentities);

        return identityRequest.build();
    }

    private static MPEvent ConvertMPEvent(JSONObject map) throws JSONException {
        if ((map.has("name")) && (map.has("type"))) {
            String name = map.getString("name");
            Integer type = map.getInt("type");
            MPEvent.Builder builder = new MPEvent.Builder(name, ConvertEventType(type));
            if (map.has("category")) {
                builder.category(map.getString("category"));
            }
            if (map.has("duration")) {
                builder.duration(map.getDouble("duration"));
            } else if (map.has("startTime") && map.has("endTime")) {
                // A JS Date reaches the bridge as an ISO string; optDouble gives NaN for it, so the event is still
                // logged, just without a duration.
                double start = map.optDouble("startTime", Double.NaN);
                double end = map.optDouble("endTime", Double.NaN);
                if (!Double.isNaN(start) && !Double.isNaN(end)) {
                    double length = end - start;
                    builder.duration(length > 0 ? length : 0);
                }
            }
            if (map.has("info")) {
                Map<String, String> customInfo = ConvertStringMap(map.getJSONObject("info"));
                builder.customAttributes(customInfo);
            }
            if (map.has("customFlags")) {
                Map<String, String> customFlags = ConvertStringMap(map.getJSONObject("customFlags"));
                for (Map.Entry<String, String> entry : customFlags.entrySet())
                {
                    builder.addCustomFlag(entry.getKey(), entry.getValue());
                }
            }

            if (map.has("shouldUploadEvent")) {
                builder.shouldUploadEvent(map.getBoolean("shouldUploadEvent"));
            }

            return  builder.build();
        }
        Log.e(LOG_TAG, "Invalid event: missing required name or type");
        return null;
    }

    private static CommerceEvent ConvertCommerceEvent(JSONObject map) throws JSONException {
        Boolean isProductAction = map.has("productActionType");
        Boolean isPromotion = map.has("promotionActionType");
        Boolean isImpression = map.has("impressions");

        if (!isProductAction && !isPromotion && !isImpression) {
            Log.e(LOG_TAG, "Invalid commerce event:" + map.toString());
            return null;
        }

        CommerceEvent.Builder builder = null;

        if (isProductAction) {
            int productActionInt = map.getInt("productActionType");
            String productAction = ConvertProductActionType(productActionInt);
            JSONArray productsArray = map.getJSONArray("products");
            JSONObject productMap = productsArray.getJSONObject(0);
            Product product = ConvertProduct(productMap);
            JSONObject transactionAttributesMap = map.getJSONObject("transactionAttributes");
            TransactionAttributes transactionAttributes = ConvertTransactionAttributes(transactionAttributesMap);
            builder = new CommerceEvent.Builder(productAction, product).transactionAttributes(transactionAttributes);

            for (int i = 1; i < productsArray.length(); ++i) {
                productMap = productsArray.getJSONObject(i);
                product = ConvertProduct(productMap);
                builder.addProduct(product);
            }
        }
        else if (isPromotion) {
            int promotionActionTypeInt = map.getInt("promotionActionType");
            String promotionAction = ConvertPromotionActionType(promotionActionTypeInt);
            JSONArray promotionsJSONArray = map.getJSONArray("promotions");
            JSONObject promotionMap = promotionsJSONArray.getJSONObject(0);
            Promotion promotion = ConvertPromotion(promotionMap);
            builder = new CommerceEvent.Builder(promotionAction, promotion);

            for (int i = 1; i < promotionsJSONArray.length(); ++i) {
                promotionMap = promotionsJSONArray.getJSONObject(i);
                promotion = ConvertPromotion(promotionMap);
                builder.addPromotion(promotion);
            }
        }
        else {
            JSONArray impressionsArray = map.getJSONArray("impressions");
            JSONObject impressionMap = impressionsArray.getJSONObject(0);
            Impression impression = ConvertImpression(impressionMap);
            builder = new CommerceEvent.Builder(impression);

            for (int i = 1; i < impressionsArray.length(); ++i) {
                impressionMap = impressionsArray.getJSONObject(i);
                impression = ConvertImpression(impressionMap);
                builder.addImpression(impression);
            }
        }

        if (map.has("shouldUploadEvent")) {
            builder.shouldUploadEvent(map.getBoolean("shouldUploadEvent"));
        }

        if (map.has("customAttributes")) {
            builder.customAttributes(ConvertStringMap(map.getJSONObject("customAttributes")));
        }

        return builder.build();
    }

    private static Product ConvertProduct(JSONObject map) throws JSONException {
        String name = map.getString("name");
        String sku = map.getString("sku");
        double unitPrice = map.getDouble("price");
        Product.Builder builder = new Product.Builder(name, sku, unitPrice);

        if (map.has("brand")) {
            String brand = map.getString("brand");
            builder.brand(brand);
        }

        if (map.has("category")) {
            String category = map.getString("category");
            builder.category(category);
        }

        if (map.has("couponCode")) {
            String couponCode = map.getString("couponCode");
            builder.couponCode(couponCode);
        }

        if (map.has("customAttributes")) {
            JSONObject customAttributesMap = map.getJSONObject("customAttributes");
            Map<String, String> customAttributes = ConvertStringMap(customAttributesMap);
            builder.customAttributes(customAttributes);
        }

        if (map.has("position")) {
            int position = map.getInt("position");
            builder.position(position);
        }

        if (map.has("quantity")) {
            double quantity = map.getDouble("quantity");
            builder.quantity(quantity);
        }

        return builder.build();
    }

    private static TransactionAttributes ConvertTransactionAttributes(JSONObject map) throws JSONException {
        if (!map.has("transactionId")) {
            return null;
        }

        TransactionAttributes transactionAttributes = new TransactionAttributes(map.getString("transactionId"));

        if (map.has("affiliation")) {
            transactionAttributes.setAffiliation(map.getString("affiliation"));
        }

        if (map.has("revenue")) {
            transactionAttributes.setRevenue(map.getDouble("revenue"));
        }

        if (map.has("shipping")) {
            transactionAttributes.setShipping(map.getDouble("shipping"));
        }

        if (map.has("tax")) {
            transactionAttributes.setTax(map.getDouble("tax"));
        }

        if (map.has("couponCode")) {
            transactionAttributes.setCouponCode(map.getString("couponCode"));
        }

        return transactionAttributes;
    }

    private static Promotion ConvertPromotion(JSONObject map) throws JSONException {
        Promotion promotion = new Promotion();

        if (map.has("id")) {
            promotion.setId(map.getString("id"));
        }

        if (map.has("name")) {
            promotion.setName(map.getString("name"));
        }

        if (map.has("creative")) {
            promotion.setCreative(map.getString("creative"));
        }

        if (map.has("position")) {
            promotion.setPosition(map.getString("position"));
        }

        return promotion;
    }

    private static Impression ConvertImpression(JSONObject map) throws JSONException {

        String listName = map.getString("impressionListName");
        JSONArray productsArray = map.getJSONArray("products");
        JSONObject productMap = productsArray.getJSONObject(0);
        Product product = ConvertProduct(productMap);
        Impression impression = new Impression(listName, product);

        for (int i = 1; i < productsArray.length(); ++i) {
            productMap = productsArray.getJSONObject(i);
            product = ConvertProduct(productMap);
            impression.addProduct(product);
        }

        return impression;
    }

    private static Map<String, String> ConvertStringMap(JSONObject jsonObject) throws JSONException {
        Map<String, String> map = new HashMap();

        if (jsonObject != null) {
            Iterator<String> iterator = jsonObject.keys();
            while (iterator.hasNext()) {
                String key = iterator.next();
                map.put(key, jsonObject.getString(key));
            }
        }

        return map;
    }

    static Map<MParticle.IdentityType, String> ConvertUserIdentities(JSONObject jsonObject) throws JSONException {
        Map<MParticle.IdentityType, String> map = new HashMap();
        if (jsonObject != null) {
            Map<String, String> stringMap = ConvertStringMap(jsonObject);
            for (Map.Entry<String, String> entry : stringMap.entrySet())
            {
                MParticle.IdentityType identity = ConvertIdentityType(entry.getKey());
                if (identity != null) {
                    String value = entry.getValue();
                    map.put(identity, value);
                }
            }
        }

        return map;
    }

    private static Map<String, String> ConvertFromUserIdentities(Map<MParticle.IdentityType, String> map) {
        Map<String, String> resultMap = new HashMap();

        for (MParticle.IdentityType key : map.keySet()) {
            String stringKey = ConvertFromIdentityType(key);
            String value = map.get(key);
            resultMap.put(stringKey, value);
        }

        return resultMap;
    }

    private static String ConvertFromIdentityType(MParticle.IdentityType val) {
        if (val.equals(MParticle.IdentityType.CustomerId)) {
            return "customerId";
        } else if (val.equals(MParticle.IdentityType.Facebook)) {
            return "facebook";
        } else if (val.equals(MParticle.IdentityType.Twitter)) {
            return "twitter";
        } else if (val.equals(MParticle.IdentityType.Google)) {
            return "google";
        } else if (val.equals(MParticle.IdentityType.Microsoft)) {
            return "microsoft";
        } else if (val.equals(MParticle.IdentityType.Yahoo)) {
            return "yahoo";
        } else if (val.equals(MParticle.IdentityType.Email)) {
            return "email";
        } else if (val.equals(MParticle.IdentityType.Alias)) {
            return "alias";
        } else if (val.equals(MParticle.IdentityType.FacebookCustomAudienceId)) {
            return "facebookCustom";
        } else if (val.equals(MParticle.IdentityType.Other2)) {
            return "other2";
        } else if (val.equals(MParticle.IdentityType.Other3)) {
            return "other3";
        } else if (val.equals(MParticle.IdentityType.Other4)) {
            return "other4";
        } else if (val.equals(MParticle.IdentityType.Other5)) {
            return "other5";
        } else if (val.equals(MParticle.IdentityType.Other6)) {
            return "other6";
        } else if (val.equals(MParticle.IdentityType.Other7)) {
            return "other7";
        } else if (val.equals(MParticle.IdentityType.Other8)) {
            return "other8";
        } else if (val.equals(MParticle.IdentityType.Other9)) {
            return "other9";
        } else if (val.equals(MParticle.IdentityType.Other10)) {
            return "other10";
        } else if (val.equals(MParticle.IdentityType.MobileNumber)) {
            return "mobileNumber";
        } else if (val.equals(MParticle.IdentityType.PhoneNumber2)) {
            return "phoneNumber2";
        } else if (val.equals(MParticle.IdentityType.PhoneNumber3)) {
            return "phoneNumber3";
        } else {
            return "other";
        }
    }

    private static MParticle.IdentityType ConvertIdentityType(String val) {
        if (val.equals("other")) {
            return MParticle.IdentityType.Other;
        } else if (val.equals("customerId")) {
            return MParticle.IdentityType.CustomerId;
        } else if (val.equals("facebook")) {
            return MParticle.IdentityType.Facebook;
        } else if (val.equals("twitter")) {
            return MParticle.IdentityType.Twitter;
        } else if (val.equals("google")) {
            return MParticle.IdentityType.Google;
        } else if (val.equals("microsoft")) {
            return MParticle.IdentityType.Microsoft;
        } else if (val.equals("yahoo")) {
            return MParticle.IdentityType.Yahoo;
        } else if (val.equals("email")) {
            return MParticle.IdentityType.Email;
        } else if (val.equals("alias")) {
            return MParticle.IdentityType.Alias;
        } else if (val.equals("facebookCustom")) {
            return MParticle.IdentityType.FacebookCustomAudienceId;
        } else if (val.equals("other2")) {
            return MParticle.IdentityType.Other2;
        } else if (val.equals("other3")) {
            return MParticle.IdentityType.Other3;
        } else if (val.equals("other4")) {
            return MParticle.IdentityType.Other4;
        } else if (val.equals("other5")) {
            return MParticle.IdentityType.Other5;
        } else if (val.equals("other6")) {
            return MParticle.IdentityType.Other6;
        } else if (val.equals("other7")) {
            return MParticle.IdentityType.Other7;
        } else if (val.equals("other8")) {
            return MParticle.IdentityType.Other8;
        } else if (val.equals("other9")) {
            return MParticle.IdentityType.Other9;
        } else if (val.equals("other10")) {
            return MParticle.IdentityType.Other10;
        } else if (val.equals("mobileNumber")) {
            return MParticle.IdentityType.MobileNumber;
        } else if (val.equals("phoneNumber2")) {
            return MParticle.IdentityType.PhoneNumber2;
        } else if (val.equals("phoneNumber3")) {
            return MParticle.IdentityType.PhoneNumber3;
        } else {
            return null;
        }
    }

    private static MParticle.EventType ConvertEventType(int eventType) throws JSONException {
        switch (eventType) {
            case 1:
                return MParticle.EventType.Navigation;
            case 2:
                return MParticle.EventType.Location;
            case 3:
                return MParticle.EventType.Search;
            case 4:
                return MParticle.EventType.Transaction;
            case 5:
                return MParticle.EventType.UserContent;
            case 6:
                return MParticle.EventType.UserPreference;
            case 7:
                return MParticle.EventType.Social;
            default:
                return MParticle.EventType.Other;
        }
    }

    private static String ConvertProductActionType(int productActionType)  throws JSONException {
        switch (productActionType) {
            case 1:
                return Product.ADD_TO_CART;
            case 2:
                return Product.REMOVE_FROM_CART;
            case 3:
                return Product.CHECKOUT;
            case 4:
                return Product.CHECKOUT_OPTION;
            case 5:
                return Product.CLICK;
            case 6:
                return Product.DETAIL;
            case 7:
                return Product.PURCHASE;
            case 8:
                return Product.REFUND;
            case 9:
                return Product.ADD_TO_WISHLIST;
            default:
                return Product.REMOVE_FROM_WISHLIST;
        }
    }

    private static String ConvertPromotionActionType(int promotionActionType) {
        switch (promotionActionType) {
            case 0:
                return Promotion.VIEW;
            default:
                return Promotion.CLICK;
        }
    }

    private static GDPRConsent ConvertGDPRConsent(JSONObject map) throws JSONException, ParseException {
        String dateStr = map.getString("timestamp");
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss");
        Date timestamp = sdf.parse(dateStr);
        
        GDPRConsent consent = GDPRConsent.builder(map.getBoolean("consented"))
        .document(map.getString("document"))
        .timestamp(timestamp.getTime())
        .location(map.getString("location"))
        .hardwareId(map.getString("hardwareId"))
        .build();

        return consent;
    }

    private static CCPAConsent ConvertCCPAConsent(JSONObject map) throws JSONException, ParseException {
        String dateStr = map.getString("timestamp");
        SimpleDateFormat sdf = new SimpleDateFormat("yyyy-MM-dd HH:mm:ss");
        Date timestamp = sdf.parse(dateStr);

        CCPAConsent consent = CCPAConsent.builder(map.getBoolean("consented"))
        .document(map.getString("document"))
        .timestamp(timestamp.getTime())
        .location(map.getString("location"))
        .hardwareId(map.getString("hardwareId"))
        .build();

        return consent;
    }
}

