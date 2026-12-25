package com.mparticle.cordova;

import android.app.Activity;
import android.provider.ContactsContract;

import com.mparticle.MPEvent;
import com.mparticle.MParticle;
import com.mparticle.WrapperSdk;
import com.mparticle.commerce.CommerceEvent;
import com.mparticle.commerce.Product;
import com.mparticle.identity.*;

import org.apache.cordova.CallbackContext;
import org.apache.cordova.PluginResult;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.junit.Before;
import org.junit.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.mockito.Mock;
import org.mockito.Mockito;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

import static org.junit.Assert.*;


public class MParticleCordovaTests {

    @Before
    public void setup() {
        MParticle.setInstance(Mockito.mock(MParticle.class));
        Mockito.when(MParticle.getInstance().getEnvironment()).thenReturn(MParticle.Environment.Production);
    }

    @Test
    public void pluginInitializeReportsTheCordovaWrapperVersion() {
        new MParticleCordovaPlugin().pluginInitialize();

        Mockito.verify(MParticle.getInstance())
                .setWrapperSdk(WrapperSdk.WrapperSdkCordova, MParticleCordovaPlugin.WRAPPER_SDK_VERSION);
        assertFalse(MParticleCordovaPlugin.WRAPPER_SDK_VERSION.isEmpty());
    }

    // A release bumps VERSION; this fails until the reported wrapper version is bumped with it.
    @Test
    public void wrapperSdkVersionMatchesThePackageVersion() throws Exception {
        File dir = new File(System.getProperty("user.dir")).getAbsoluteFile();
        while (dir != null && !(new File(dir, "VERSION").isFile() && new File(dir, "plugin/plugin.xml").isFile())) {
            dir = dir.getParentFile();
        }
        assertNotNull("VERSION file not found above " + System.getProperty("user.dir"), dir);
        String version = new String(Files.readAllBytes(new File(dir, "VERSION").toPath()), StandardCharsets.UTF_8)
                .split("\\R", 2)[0].trim();

        assertEquals(version, MParticleCordovaPlugin.WRAPPER_SDK_VERSION);
    }

    @Test
    public void pluginInitializeDoesNotCrashBeforeMParticleStarts() {
        MParticle.setInstance(null);

        new MParticleCordovaPlugin().pluginInitialize();
    }

    private static int IntFromEventType(MParticle.EventType eventType) {
        switch (eventType) {
            case Navigation:
                return 1;
            case Location:
                return 2;
            case Search:
                return 3;
            case Transaction:
                return 4;
            case UserContent:
                return 5;
            case UserPreference:
                return 6;
            case Social:
                return 7;
            default:
                return 8; // Other
        }
    }

    private static int IntFromProductActionType(String productActionType) {
        switch (productActionType) {
            case Product.ADD_TO_CART:
                return 1;
            case Product.REMOVE_FROM_CART:
                return 2;
            case Product.CHECKOUT:
                return 3;
            case Product.CHECKOUT_OPTION:
                return 4;
            case Product.CLICK:
                return 5;
            case Product.DETAIL:
                return 6;
            case Product.PURCHASE:
                return 7;
            case Product.REFUND:
                return 8;
            case Product.ADD_TO_WISHLIST:
                return 9;
            default:
                return 10; // Product.REMOVE_FROM_WISHLIST
        }
    }

    @Test
    public void testLogEvent() throws Exception {
        String eventName = "Test event";
        MParticle.EventType eventType = MParticle.EventType.Other;
        int type = IntFromEventType(eventType);
        JSONObject info = new JSONObject();
        Map<String, String> attributes = new HashMap();
        attributes.put("Test key", "Test value");
        info.put("Test key", "Test value");
        MPEvent event = new MPEvent.Builder(eventName, eventType)
                .customAttributes(attributes)
                .build();

        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
        JSONArray array = new JSONArray();
        array.put(eventName);
        array.put(type);
        array.put(info);

        plugin.logEvent(array);

        Mockito.verify(MParticle.getInstance()).logEvent(event);
    }

    @Test
    public void testLogCommerceEvent() throws Exception {
        JSONObject jsonCommerceEvent = new JSONObject();

        JSONObject jsonProduct = new JSONObject();
        jsonProduct.put("name", "Test product");
        jsonProduct.put("sku", "123");
        jsonProduct.put("price", 19.99);

        JSONArray products = new JSONArray();
        products.put(jsonProduct);


        JSONObject jsonTransactionAttributes = new JSONObject();
        jsonTransactionAttributes.put("id", "Test transaction id");

        jsonCommerceEvent.put("productActionType", IntFromProductActionType(Product.ADD_TO_CART));
        jsonCommerceEvent.put("products", products);
        jsonCommerceEvent.put("transactionAttributes", jsonTransactionAttributes);

        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
        JSONArray array = new JSONArray();
        array.put(jsonCommerceEvent);

        plugin.logCommerceEvent(array);

        ArgumentCaptor<CommerceEvent> commerceEventArgumentCaptor = ArgumentCaptor.forClass(CommerceEvent.class);
        Mockito.verify(MParticle.getInstance()).logEvent(commerceEventArgumentCaptor.capture());
        CommerceEvent loggedEvent = commerceEventArgumentCaptor.getValue();
        Product product1 = loggedEvent.getProducts().get(0);
        assertEquals(product1.getName(), "Test product");
        assertEquals(product1.getSku(), "123");
        assertEquals(product1.getUnitPrice(), 19.99, 0.0001);
    }

    @Test
    public void testExecuteDispatchesLogMPEvent() throws Exception {
        JSONObject eventJson = new JSONObject();
        eventJson.put("name", "Custom MP Event");
        eventJson.put("type", IntFromEventType(MParticle.EventType.Navigation));
        eventJson.put("info", new JSONObject().put("key", "value"));

        JSONArray args = new JSONArray();
        args.put(eventJson);

        org.apache.cordova.CallbackContext callbackContext = Mockito.mock(org.apache.cordova.CallbackContext.class);
        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
        boolean handled = plugin.execute("logMPEvent", args, callbackContext);

        assertTrue(handled);
        ArgumentCaptor<MPEvent> captor = ArgumentCaptor.forClass(MPEvent.class);
        Mockito.verify(MParticle.getInstance()).logEvent(captor.capture());
        assertEquals("Custom MP Event", captor.getValue().getEventName());
    }

    @Test
    public void testLogCommerceEventPromotionsDoesNotDuplicateFirst() throws Exception {
        JSONObject promo1 = new JSONObject().put("id", "p1").put("name", "Promo 1").put("creative", "c1").put("position", "1");
        JSONObject promo2 = new JSONObject().put("id", "p2").put("name", "Promo 2").put("creative", "c2").put("position", "2");
        JSONArray promotions = new JSONArray().put(promo1).put(promo2);

        JSONObject jsonCommerceEvent = new JSONObject();
        jsonCommerceEvent.put("promotionActionType", 0);
        jsonCommerceEvent.put("promotions", promotions);

        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
        plugin.logCommerceEvent(new JSONArray().put(jsonCommerceEvent));

        ArgumentCaptor<CommerceEvent> captor = ArgumentCaptor.forClass(CommerceEvent.class);
        Mockito.verify(MParticle.getInstance()).logEvent(captor.capture());
        assertEquals(2, captor.getValue().getPromotions().size());
        assertEquals("p1", captor.getValue().getPromotions().get(0).getId());
        assertEquals("p2", captor.getValue().getPromotions().get(1).getId());
    }

    @Test
    public void testLogCommerceEventImpressionsDoesNotDuplicateFirst() throws Exception {
        JSONObject product = new JSONObject().put("name", "P1").put("sku", "s1").put("price", 5.0);
        JSONObject imp1 = new JSONObject().put("impressionListName", "List 1").put("products", new JSONArray().put(product));
        JSONObject imp2 = new JSONObject().put("impressionListName", "List 2").put("products", new JSONArray().put(product));

        JSONObject jsonCommerceEvent = new JSONObject();
        jsonCommerceEvent.put("impressions", new JSONArray().put(imp1).put(imp2));

        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
        plugin.logCommerceEvent(new JSONArray().put(jsonCommerceEvent));

        ArgumentCaptor<CommerceEvent> captor = ArgumentCaptor.forClass(CommerceEvent.class);
        Mockito.verify(MParticle.getInstance()).logEvent(captor.capture());
        assertEquals(2, captor.getValue().getImpressions().size());
        assertEquals("List 1", captor.getValue().getImpressions().get(0).getListName());
        assertEquals("List 2", captor.getValue().getImpressions().get(1).getListName());
    }

    @Test
    public void testIdentityConversionMapsExtendedTypesWithoutOverwritingOther() throws Exception {
        JSONObject identities = new JSONObject();
        identities.put("other", "other-val");
        identities.put("other5", "other5-val");
        identities.put("other6", "other6-val");
        identities.put("other7", "other7-val");
        identities.put("other8", "other8-val");
        identities.put("other9", "other9-val");
        identities.put("other10", "other10-val");
        identities.put("mobileNumber", "555-0100");
        identities.put("phoneNumber2", "555-0101");
        identities.put("phoneNumber3", "555-0102");
        identities.put("iosIDFA", "ios-only-val");

        Map<MParticle.IdentityType, String> mapped = MParticleCordovaPlugin.ConvertUserIdentities(identities);
        assertEquals("other-val", mapped.get(MParticle.IdentityType.Other));
        assertEquals("other5-val", mapped.get(MParticle.IdentityType.Other5));
        assertEquals("other6-val", mapped.get(MParticle.IdentityType.Other6));
        assertEquals("other7-val", mapped.get(MParticle.IdentityType.Other7));
        assertEquals("other8-val", mapped.get(MParticle.IdentityType.Other8));
        assertEquals("other9-val", mapped.get(MParticle.IdentityType.Other9));
        assertEquals("other10-val", mapped.get(MParticle.IdentityType.Other10));
        assertEquals("555-0100", mapped.get(MParticle.IdentityType.MobileNumber));
        assertEquals("555-0101", mapped.get(MParticle.IdentityType.PhoneNumber2));
        assertEquals("555-0102", mapped.get(MParticle.IdentityType.PhoneNumber3));
        assertEquals(10, mapped.size());
    }

    @Test
    public void testReportWrapperRouteRunsOnUiThreadWithHost() throws Exception {
        MParticle.Internal internal = Mockito.mock(MParticle.Internal.class);
        Mockito.when(MParticle.getInstance().Internal()).thenReturn(internal);

        Activity hostActivity = Mockito.mock(Activity.class);
        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin() {
            @Override
            Activity getHostActivity() {
                return hostActivity;
            }
        };

        JSONArray args = new JSONArray();
        args.put("/orders/:id");
        args.put("route-1");
        args.put(new JSONObject().put("tab", "recent"));

        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("reportWrapperRoute", args, callbackContext));

        ArgumentCaptor<Runnable> runnableCaptor = ArgumentCaptor.forClass(Runnable.class);
        Mockito.verify(hostActivity).runOnUiThread(runnableCaptor.capture());
        Mockito.verify(internal, Mockito.never()).reportWrapperRoute(
                Mockito.any(),
                Mockito.any(),
                Mockito.any(),
                Mockito.any()
        );
        Mockito.verify(callbackContext).sendPluginResult(Mockito.any(PluginResult.class));

        runnableCaptor.getValue().run();

        Map<String, String> expectedAttrs = new HashMap<String, String>();
        expectedAttrs.put("tab", "recent");
        Mockito.verify(internal).reportWrapperRoute("/orders/:id", "route-1", expectedAttrs, hostActivity);
    }

    @Test
    public void testReportWrapperRouteWithoutHostDoesNothing() throws Exception {
        MParticle.Internal internal = Mockito.mock(MParticle.Internal.class);
        Mockito.when(MParticle.getInstance().Internal()).thenReturn(internal);

        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin() {
            @Override
            Activity getHostActivity() {
                return null;
            }
        };

        JSONArray args = new JSONArray();
        args.put("/home");
        args.put("route-home");

        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("reportWrapperRoute", args, callbackContext));

        Mockito.verify(internal, Mockito.never()).reportWrapperRoute(
                Mockito.any(),
                Mockito.any(),
                Mockito.any(),
                Mockito.any()
        );
        Mockito.verify(callbackContext).sendPluginResult(Mockito.any(PluginResult.class));
    }

    @Test
    public void testKeyedSelectPlacementsQueuesBehindReportWrapperRoute() throws Exception {
        MParticle.Internal internal = Mockito.mock(MParticle.Internal.class);
        Mockito.when(MParticle.getInstance().Internal()).thenReturn(internal);

        final List<Runnable> uiQueue = new ArrayList<Runnable>();
        Activity hostActivity = Mockito.mock(Activity.class);
        Mockito.doAnswer(invocation -> {
            uiQueue.add(invocation.getArgument(0));
            return null;
        }).when(hostActivity).runOnUiThread(Mockito.any(Runnable.class));

        Runnable keyedCall = Mockito.mock(Runnable.class);
        Runnable fallbackCall = Mockito.mock(Runnable.class);

        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin() {
            @Override
            Activity getHostActivity() {
                return hostActivity;
            }

            @Override
            RoktPluginDelegate createRoktDelegate() {
                return new RoktPluginDelegate() {
                    @Override
                    public void selectPlacements(JSONArray args, CallbackContext callbackContext) throws JSONException {
                        RoktKitAvailability.dispatchKeyedSelectPlacements(
                                hostActivity, callbackContext, keyedCall, fallbackCall);
                    }

                    @Override
                    public void selectShoppableAds(JSONArray args, CallbackContext callbackContext) {
                    }

                    @Override
                    public void purchaseFinalized(JSONArray args, CallbackContext callbackContext) {
                    }

                    @Override
                    public void setSessionId(JSONArray args, CallbackContext callbackContext) {
                    }

                    @Override
                    public void getSessionId(CallbackContext callbackContext) {
                    }

                    @Override
                    public void roktEvents(JSONArray args, CallbackContext callbackContext) {
                    }

                    @Override
                    public void onDestroy() {
                    }
                };
            }
        };

        JSONArray routeArgs = new JSONArray();
        routeArgs.put("/checkout");
        routeArgs.put("route-1");
        CallbackContext routeCb = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("reportWrapperRoute", routeArgs, routeCb));

        JSONArray placementArgs = new JSONArray();
        placementArgs.put("RoktExperience");
        placementArgs.put(new JSONObject());
        placementArgs.put(JSONObject.NULL);
        placementArgs.put("route-1");
        CallbackContext placementCb = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("selectPlacements", placementArgs, placementCb));

        assertEquals(2, uiQueue.size());
        Mockito.verify(internal, Mockito.never()).reportWrapperRoute(
                Mockito.any(), Mockito.any(), Mockito.any(), Mockito.any());
        Mockito.verify(keyedCall, Mockito.never()).run();
        Mockito.verify(placementCb, Mockito.never()).success();

        for (Runnable r : uiQueue) {
            r.run();
        }

        InOrder order = Mockito.inOrder(internal, keyedCall);
        order.verify(internal).reportWrapperRoute("/checkout", "route-1", null, hostActivity);
        order.verify(keyedCall).run();
        Mockito.verify(fallbackCall, Mockito.never()).run();
        Mockito.verify(placementCb).success();
    }

    @Test
    public void testKeyedSelectPlacementsFallsBackWhenRouteMethodMissing() throws Exception {
        Activity hostActivity = Mockito.mock(Activity.class);
        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        Runnable fallbackCall = Mockito.mock(Runnable.class);

        RoktKitAvailability.dispatchKeyedSelectPlacements(
                hostActivity,
                callbackContext,
                () -> {
                    throw new NoSuchMethodError("selectPlacementsForWrapperRoute");
                },
                fallbackCall
        );

        ArgumentCaptor<Runnable> runnableCaptor = ArgumentCaptor.forClass(Runnable.class);
        Mockito.verify(hostActivity).runOnUiThread(runnableCaptor.capture());
        runnableCaptor.getValue().run();

        Mockito.verify(fallbackCall).run();
        Mockito.verify(callbackContext).success();
    }

    @Test
    public void testKeyedSelectPlacementsCatchesRuntimeExceptionAndReportsError() {
        Activity hostActivity = Mockito.mock(Activity.class);
        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        Runnable fallbackCall = Mockito.mock(Runnable.class);

        RoktKitAvailability.dispatchKeyedSelectPlacements(
                hostActivity,
                callbackContext,
                () -> {
                    throw new IllegalStateException("kit boom");
                },
                fallbackCall
        );

        ArgumentCaptor<Runnable> runnableCaptor = ArgumentCaptor.forClass(Runnable.class);
        Mockito.verify(hostActivity).runOnUiThread(runnableCaptor.capture());
        runnableCaptor.getValue().run();

        Mockito.verify(fallbackCall, Mockito.never()).run();
        Mockito.verify(callbackContext).error("kit boom");
        Mockito.verify(callbackContext, Mockito.never()).success();
    }

    @Test
    public void testNonBlankRouteKeyRejectsWhitespaceAndNonStrings() {
        assertNull(RoktKitAvailability.nonBlankRouteKey(null));
        assertNull(RoktKitAvailability.nonBlankRouteKey(123));
        assertNull(RoktKitAvailability.nonBlankRouteKey(""));
        assertNull(RoktKitAvailability.nonBlankRouteKey("   "));
        assertNull(RoktKitAvailability.nonBlankRouteKey("\t\n\r"));
        assertNull(RoktKitAvailability.nonBlankRouteKey("\u0085"));
        assertNull(RoktKitAvailability.nonBlankRouteKey("\u00A0"));
        assertNull(RoktKitAvailability.nonBlankRouteKey("\uFEFF"));
        assertEquals("route-1", RoktKitAvailability.nonBlankRouteKey("route-1"));
        assertEquals(" route-1 ", RoktKitAvailability.nonBlankRouteKey(" route-1 "));
    }

    @Test
    public void testReportWrapperRouteNormalizesWhitespaceRouteKeyToNull() throws Exception {
        MParticle.Internal internal = Mockito.mock(MParticle.Internal.class);
        Mockito.when(MParticle.getInstance().Internal()).thenReturn(internal);

        Activity hostActivity = Mockito.mock(Activity.class);
        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin() {
            @Override
            Activity getHostActivity() {
                return hostActivity;
            }
        };

        JSONArray args = new JSONArray();
        args.put("/home");
        args.put("  \t\u0085\u00A0 ");

        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("reportWrapperRoute", args, callbackContext));

        ArgumentCaptor<Runnable> runnableCaptor = ArgumentCaptor.forClass(Runnable.class);
        Mockito.verify(hostActivity).runOnUiThread(runnableCaptor.capture());
        runnableCaptor.getValue().run();

        Mockito.verify(internal).reportWrapperRoute("/home", null, null, hostActivity);
    }

    @Test
    public void testObserveAutoScreenEnabledSendsCurrentStateAndReadsLiveStateOnChange() throws Exception {
        MParticle.Internal internal = Mockito.mock(MParticle.Internal.class);
        Mockito.when(MParticle.getInstance().Internal()).thenReturn(internal);
        Mockito.when(internal.isAutoScreenTrackingActive()).thenReturn(true);

        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), callbackContext));

        ArgumentCaptor<MParticle.AutoScreenEnabledListener> listenerCaptor =
                ArgumentCaptor.forClass(MParticle.AutoScreenEnabledListener.class);
        Mockito.verify(internal).addAutoScreenEnabledListener(listenerCaptor.capture());

        ArgumentCaptor<PluginResult> resultCaptor = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(callbackContext).sendPluginResult(resultCaptor.capture());
        assertEquals(PluginResult.Status.OK.ordinal(), resultCaptor.getValue().getStatus());
        assertTrue(resultCaptor.getValue().getKeepCallback());
        assertEquals("true", resultCaptor.getValue().getMessage());

        // Callback parameter says true, but live state is now false; listener must send live state.
        Mockito.when(internal.isAutoScreenTrackingActive()).thenReturn(false);
        listenerCaptor.getValue().onAutoScreenEnabledChanged(true);

        resultCaptor = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(callbackContext, Mockito.times(2)).sendPluginResult(resultCaptor.capture());
        assertEquals("false", resultCaptor.getAllValues().get(1).getMessage());
        assertTrue(resultCaptor.getAllValues().get(1).getKeepCallback());
    }

    @Test
    public void testObserveAutoScreenEnabledReplaceResetAndDestroyReleaseCallback() throws Exception {
        MParticle.Internal internal = Mockito.mock(MParticle.Internal.class);
        Mockito.when(MParticle.getInstance().Internal()).thenReturn(internal);
        Mockito.when(internal.isAutoScreenTrackingActive()).thenReturn(true);

        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
        CallbackContext cb1 = Mockito.mock(CallbackContext.class);
        CallbackContext cb2 = Mockito.mock(CallbackContext.class);

        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), cb1));
        ArgumentCaptor<MParticle.AutoScreenEnabledListener> listenerCaptor =
                ArgumentCaptor.forClass(MParticle.AutoScreenEnabledListener.class);
        Mockito.verify(internal).addAutoScreenEnabledListener(listenerCaptor.capture());
        MParticle.AutoScreenEnabledListener listener1 = listenerCaptor.getValue();

        // Replace cb1 with cb2.
        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), cb2));
        Mockito.verify(internal).removeAutoScreenEnabledListener(listener1);
        ArgumentCaptor<PluginResult> cb1Results = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(cb1, Mockito.times(2)).sendPluginResult(cb1Results.capture());
        assertEquals(PluginResult.Status.NO_RESULT.ordinal(), cb1Results.getAllValues().get(1).getStatus());
        assertFalse(cb1Results.getAllValues().get(1).getKeepCallback());

        // onReset releases active callback.
        plugin.onReset();
        ArgumentCaptor<PluginResult> cb2Results = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(cb2, Mockito.times(2)).sendPluginResult(cb2Results.capture());
        assertEquals(PluginResult.Status.NO_RESULT.ordinal(), cb2Results.getAllValues().get(1).getStatus());
        assertFalse(cb2Results.getAllValues().get(1).getKeepCallback());

        // onDestroy releases active callback.
        CallbackContext cb3 = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), cb3));
        plugin.onDestroy();
        ArgumentCaptor<PluginResult> cb3Results = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(cb3, Mockito.times(2)).sendPluginResult(cb3Results.capture());
        assertEquals(PluginResult.Status.NO_RESULT.ordinal(), cb3Results.getAllValues().get(1).getStatus());
        assertFalse(cb3Results.getAllValues().get(1).getKeepCallback());
    }

    @Test
    public void testAutoScreenObserverReregistersFreshListenerAcrossResetAndSwitchWorkspace() throws Exception {
        MParticle instanceA = MParticle.getInstance();
        MParticle.Internal internalA = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceA.Internal()).thenReturn(internalA);
        Mockito.when(internalA.isAutoScreenTrackingActive()).thenReturn(true);

        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), callbackContext));

        ArgumentCaptor<MParticle.AutoScreenEnabledListener> captorA =
                ArgumentCaptor.forClass(MParticle.AutoScreenEnabledListener.class);
        Mockito.verify(internalA).addAutoScreenEnabledListener(captorA.capture());
        MParticle.AutoScreenEnabledListener listenerA = captorA.getValue();

        // Simulate switchWorkspace to instanceB.
        MParticle instanceB = Mockito.mock(MParticle.class);
        MParticle.Internal internalB = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceB.Internal()).thenReturn(internalB);
        Mockito.when(internalB.isAutoScreenTrackingActive()).thenReturn(false);
        MParticle.setInstance(instanceB);

        plugin.onResume(false);

        Mockito.verify(internalA).removeAutoScreenEnabledListener(listenerA);
        ArgumentCaptor<MParticle.AutoScreenEnabledListener> captorB =
                ArgumentCaptor.forClass(MParticle.AutoScreenEnabledListener.class);
        Mockito.verify(internalB).addAutoScreenEnabledListener(captorB.capture());
        MParticle.AutoScreenEnabledListener listenerB = captorB.getValue();
        assertNotSame(listenerA, listenerB);

        // Stale listener from instanceA is ignored.
        listenerA.onAutoScreenEnabledChanged(true);
        Mockito.verify(callbackContext, Mockito.times(2)).sendPluginResult(Mockito.any(PluginResult.class));

        // Simulate reset to null (emits false once, no spam on repeat).
        MParticle.setInstance(null);
        plugin.rebindAutoScreenListenerIfNeeded();
        plugin.rebindAutoScreenListenerIfNeeded();
        Mockito.verify(internalB).removeAutoScreenEnabledListener(listenerB);
        Mockito.verify(callbackContext, Mockito.times(3)).sendPluginResult(Mockito.any(PluginResult.class));

        // Restart with instanceC registers a fresh listener and emits true.
        MParticle instanceC = Mockito.mock(MParticle.class);
        MParticle.Internal internalC = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceC.Internal()).thenReturn(internalC);
        Mockito.when(internalC.isAutoScreenTrackingActive()).thenReturn(true);
        MParticle.setInstance(instanceC);

        plugin.rebindAutoScreenListenerIfNeeded();
        ArgumentCaptor<MParticle.AutoScreenEnabledListener> captorC =
                ArgumentCaptor.forClass(MParticle.AutoScreenEnabledListener.class);
        Mockito.verify(internalC).addAutoScreenEnabledListener(captorC.capture());
        assertNotSame(listenerB, captorC.getValue());

        ArgumentCaptor<PluginResult> results = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(callbackContext, Mockito.times(4)).sendPluginResult(results.capture());
        assertEquals("true", results.getAllValues().get(0).getMessage());
        assertEquals("false", results.getAllValues().get(1).getMessage());
        assertEquals("false", results.getAllValues().get(2).getMessage());
        assertEquals("true", results.getAllValues().get(3).getMessage());
    }

    @Test
    public void testObserveAutoScreenEnabledDetachesListenerWhenInitialReadFails() throws Exception {
        MParticle.Internal internal = Mockito.mock(MParticle.Internal.class);
        Mockito.when(MParticle.getInstance().Internal()).thenReturn(internal);
        Mockito.when(internal.isAutoScreenTrackingActive()).thenThrow(new IllegalStateException("read failed"));

        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), callbackContext));

        ArgumentCaptor<MParticle.AutoScreenEnabledListener> captor =
                ArgumentCaptor.forClass(MParticle.AutoScreenEnabledListener.class);
        Mockito.verify(internal).addAutoScreenEnabledListener(captor.capture());
        Mockito.verify(internal).removeAutoScreenEnabledListener(captor.getValue());
        Mockito.verify(callbackContext).error("read failed");
    }

    @Test
    public void testAutoScreenObserverRebindFailureSendsFalseDeduplicatesAndRetries() throws Exception {
        MParticle instanceA = MParticle.getInstance();
        MParticle.Internal internalA = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceA.Internal()).thenReturn(internalA);
        Mockito.when(internalA.isAutoScreenTrackingActive()).thenReturn(true);

        final List<Integer> scheduledGenerations = new ArrayList<Integer>();
        final List<Long> scheduledDelays = new ArrayList<Long>();
        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin() {
            @Override
            void scheduleAutoScreenRebindRetryLocked(int generation, long delayMs) {
                scheduledGenerations.add(generation);
                scheduledDelays.add(delayMs);
            }
        };
        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), callbackContext));

        ArgumentCaptor<MParticle.AutoScreenEnabledListener> captorA =
                ArgumentCaptor.forClass(MParticle.AutoScreenEnabledListener.class);
        Mockito.verify(internalA).addAutoScreenEnabledListener(captorA.capture());

        MParticle instanceB = Mockito.mock(MParticle.class);
        MParticle.Internal internalB = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceB.Internal()).thenReturn(internalB);
        Mockito.doThrow(new IllegalStateException("rebind failed"))
                .when(internalB).addAutoScreenEnabledListener(Mockito.any(MParticle.AutoScreenEnabledListener.class));
        MParticle.setInstance(instanceB);

        plugin.rebindAutoScreenListenerIfNeeded();
        // Repeated bridge call while still failing must not spam duplicate false notifications.
        plugin.rebindAutoScreenListenerIfNeeded();

        Mockito.verify(internalA).removeAutoScreenEnabledListener(captorA.getValue());
        ArgumentCaptor<PluginResult> results = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(callbackContext, Mockito.times(2)).sendPluginResult(results.capture());
        assertEquals(PluginResult.Status.OK.ordinal(), results.getAllValues().get(1).getStatus());
        assertEquals("false", results.getAllValues().get(1).getMessage());
        assertTrue(results.getAllValues().get(1).getKeepCallback());
        assertEquals(1, scheduledGenerations.size());
        assertEquals(Long.valueOf(1000L), scheduledDelays.get(0));

        // Scheduled retry fires while still failing, backing off to 2000ms without duplicating false.
        plugin.runScheduledAutoScreenRebind(scheduledGenerations.get(0));
        Mockito.verify(callbackContext, Mockito.times(2)).sendPluginResult(Mockito.any(PluginResult.class));
        assertEquals(2, scheduledGenerations.size());
        assertEquals(Long.valueOf(2000L), scheduledDelays.get(1));

        // Recovering SDK instance emits true when scheduled retry runs.
        MParticle instanceC = Mockito.mock(MParticle.class);
        MParticle.Internal internalC = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceC.Internal()).thenReturn(internalC);
        Mockito.when(internalC.isAutoScreenTrackingActive()).thenReturn(true);
        MParticle.setInstance(instanceC);

        plugin.runScheduledAutoScreenRebind(scheduledGenerations.get(1));

        Mockito.verify(internalC).addAutoScreenEnabledListener(Mockito.any(MParticle.AutoScreenEnabledListener.class));
        results = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(callbackContext, Mockito.times(3)).sendPluginResult(results.capture());
        assertEquals(PluginResult.Status.OK.ordinal(), results.getAllValues().get(2).getStatus());
        assertEquals("true", results.getAllValues().get(2).getMessage());
        assertTrue(results.getAllValues().get(2).getKeepCallback());
    }

    @Test
    public void testAutoScreenObserverRebindInternalThrowsKeepsListenerAndResyncsOnRecovery() throws Exception {
        MParticle instanceA = MParticle.getInstance();
        MParticle.Internal internalA = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceA.Internal()).thenReturn(internalA);
        Mockito.when(internalA.isAutoScreenTrackingActive()).thenReturn(true);

        final List<Integer> scheduledGenerations = new ArrayList<Integer>();
        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin() {
            @Override
            void scheduleAutoScreenRebindRetryLocked(int generation, long delayMs) {
                scheduledGenerations.add(generation);
            }
        };
        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), callbackContext));

        Mockito.when(instanceA.Internal()).thenThrow(new IllegalStateException("internal failed"));
        plugin.rebindAutoScreenListenerIfNeeded();

        ArgumentCaptor<PluginResult> results = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(callbackContext, Mockito.times(2)).sendPluginResult(results.capture());
        assertEquals(PluginResult.Status.OK.ordinal(), results.getAllValues().get(1).getStatus());
        assertEquals("false", results.getAllValues().get(1).getMessage());
        assertTrue(results.getAllValues().get(1).getKeepCallback());
        assertEquals(1, scheduledGenerations.size());

        // Recovery reuses the existing listener instead of registering a duplicate.
        Mockito.doReturn(internalA).when(instanceA).Internal();
        plugin.runScheduledAutoScreenRebind(scheduledGenerations.get(0));

        Mockito.verify(internalA, Mockito.times(1))
                .addAutoScreenEnabledListener(Mockito.any(MParticle.AutoScreenEnabledListener.class));
        results = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(callbackContext, Mockito.times(3)).sendPluginResult(results.capture());
        assertEquals(PluginResult.Status.OK.ordinal(), results.getAllValues().get(2).getStatus());
        assertEquals("true", results.getAllValues().get(2).getMessage());
        assertTrue(results.getAllValues().get(2).getKeepCallback());
    }

    @Test
    public void testAutoScreenObserverRebindSendFailureRetriesAndSendsFalseWhenSdkNull() throws Exception {
        MParticle instanceA = MParticle.getInstance();
        MParticle.Internal internalA = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceA.Internal()).thenReturn(internalA);
        Mockito.when(internalA.isAutoScreenTrackingActive()).thenReturn(true);

        final List<Integer> scheduledGenerations = new ArrayList<Integer>();
        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin() {
            @Override
            void scheduleAutoScreenRebindRetryLocked(int generation, long delayMs) {
                scheduledGenerations.add(generation);
            }
        };
        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), callbackContext));

        ArgumentCaptor<MParticle.AutoScreenEnabledListener> captorA =
                ArgumentCaptor.forClass(MParticle.AutoScreenEnabledListener.class);
        Mockito.verify(internalA).addAutoScreenEnabledListener(captorA.capture());

        Mockito.doThrow(new IllegalStateException("callback broken"))
                .when(callbackContext).sendPluginResult(Mockito.any(PluginResult.class));
        MParticle instanceB = Mockito.mock(MParticle.class);
        MParticle.Internal internalB = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceB.Internal()).thenReturn(internalB);
        Mockito.doThrow(new IllegalStateException("rebind failed"))
                .when(internalB).addAutoScreenEnabledListener(Mockito.any(MParticle.AutoScreenEnabledListener.class));
        MParticle.setInstance(instanceB);

        plugin.rebindAutoScreenListenerIfNeeded();

        Mockito.verify(internalA).removeAutoScreenEnabledListener(captorA.getValue());
        assertEquals(1, scheduledGenerations.size());

        // Callback recovers while SDK is now null: false must still be delivered on retry,
        // and a retry stays scheduled until a live SDK instance returns.
        Mockito.doNothing().when(callbackContext).sendPluginResult(Mockito.any(PluginResult.class));
        MParticle.setInstance(null);
        plugin.runScheduledAutoScreenRebind(scheduledGenerations.get(0));

        ArgumentCaptor<PluginResult> results = ArgumentCaptor.forClass(PluginResult.class);
        Mockito.verify(callbackContext, Mockito.times(3)).sendPluginResult(results.capture());
        assertEquals(PluginResult.Status.OK.ordinal(), results.getAllValues().get(2).getStatus());
        assertEquals("false", results.getAllValues().get(2).getMessage());
        assertTrue(results.getAllValues().get(2).getKeepCallback());
        assertEquals(2, scheduledGenerations.size());

        // After reset while that retry is still pending, its generation must be ignored
        // even after a replacement observer is registered on a healthy SDK instance.
        int pendingGen = scheduledGenerations.get(1);
        plugin.onReset();
        Mockito.verify(callbackContext, Mockito.times(4)).sendPluginResult(Mockito.any(PluginResult.class));

        MParticle instanceC = Mockito.mock(MParticle.class);
        MParticle.Internal internalC = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceC.Internal()).thenReturn(internalC);
        Mockito.when(internalC.isAutoScreenTrackingActive()).thenReturn(true);
        MParticle.setInstance(instanceC);
        CallbackContext replacementCallback = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), replacementCallback));

        plugin.runScheduledAutoScreenRebind(pendingGen);
        Mockito.verify(replacementCallback, Mockito.times(1)).sendPluginResult(Mockito.any(PluginResult.class));
        Mockito.verify(callbackContext, Mockito.times(4)).sendPluginResult(Mockito.any(PluginResult.class));
    }

    @Test
    public void testAutoScreenObserverRetainedListenerClearsFailureFlagsAndCancelsRetry() throws Exception {
        MParticle instanceA = MParticle.getInstance();
        MParticle.Internal internalA = Mockito.mock(MParticle.Internal.class);
        Mockito.when(instanceA.Internal()).thenReturn(internalA);
        Mockito.when(internalA.isAutoScreenTrackingActive()).thenReturn(true);

        final List<Integer> scheduledGenerations = new ArrayList<Integer>();
        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin() {
            @Override
            void scheduleAutoScreenRebindRetryLocked(int generation, long delayMs) {
                scheduledGenerations.add(generation);
            }
        };
        CallbackContext callbackContext = Mockito.mock(CallbackContext.class);
        assertTrue(plugin.execute("observeAutoScreenEnabled", new JSONArray(), callbackContext));

        ArgumentCaptor<MParticle.AutoScreenEnabledListener> captor =
                ArgumentCaptor.forClass(MParticle.AutoScreenEnabledListener.class);
        Mockito.verify(internalA).addAutoScreenEnabledListener(captor.capture());

        // Transient Internal() failure sends false and queues a retry.
        Mockito.when(instanceA.Internal()).thenThrow(new IllegalStateException("internal failed"));
        plugin.rebindAutoScreenListenerIfNeeded();
        assertEquals(1, scheduledGenerations.size());
        Mockito.verify(callbackContext, Mockito.times(2)).sendPluginResult(Mockito.any(PluginResult.class));

        // SDK recovers and retained listener emits live true before the queued retry fires.
        Mockito.doReturn(internalA).when(instanceA).Internal();
        captor.getValue().onAutoScreenEnabledChanged(true);
        Mockito.verify(callbackContext, Mockito.times(3)).sendPluginResult(Mockito.any(PluginResult.class));

        // The invalidated retry generation must not re-send true.
        plugin.runScheduledAutoScreenRebind(scheduledGenerations.get(0));
        Mockito.verify(callbackContext, Mockito.times(3)).sendPluginResult(Mockito.any(PluginResult.class));
    }

//    @Test
//    public void testSetUserAttribute() throws Exception {
//        String key = "Test key";
//        String value = "Test value";
//        MParticleUser user = MParticle.getInstance().Identity().getUser(Long.parseLong("12345"));
//
//        if (user != null) {
//            MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
//            JSONArray array = new JSONArray();
//            array.put(user.getId());
//            array.put(key);
//            array.put(value);
//
//            plugin.setUserAttribute(array);
//
//            Mockito.verify(user.setUserAttribute("Test key", "Test value"));
//        }
//    }
//
//    @Test
//    public void testSetUserAttributeArray() throws Exception {
//        String key = "Test key";
//        String value1 = "Test value 1";
//        String value2 = "Test value 2";
//        JSONArray valuesArray = new JSONArray();
//        valuesArray.put(value1);
//        valuesArray.put(value2);
//        MParticleUser user = MParticle.getInstance().Identity().getCurrentUser();
//
//        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
//        JSONArray array = new JSONArray();
//        array.put(user.getId());
//        array.put(key);
//        array.put(valuesArray);
//
//        plugin.setUserAttributeArray(array);
//
//        List list = new ArrayList();
//        list.add("Test value 1");
//        list.add("Test value 2");
//        Mockito.verify(user.setUserAttributeList("Test key", list));
//    }
//
//    @Test
//    public void testSetUserTag() throws Exception {
//        String key = "Test key";
//        MParticleUser user = MParticle.getInstance().Identity().getCurrentUser();
//
//        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
//        JSONArray array = new JSONArray();
//        array.put(user.getId());
//        array.put(key);
//
//        plugin.setUserTag(array);
//
//        Mockito.verify(user.setUserTag("Test key"));
//    }
//
//    @Test
//    public void testRemoveUserAttribute() throws Exception {
//        String key = "Test key";
//        MParticleUser user = MParticle.getInstance().Identity().getCurrentUser();
//
//        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
//        JSONArray array = new JSONArray();
//        array.put(user.getId());
//        array.put(key);
//
//        plugin.removeUserAttribute(array);
//
//        Mockito.verify(user.removeUserAttribute("Test key"));
//    }
//
//    @Test
//    public void testSetUserIdentity() throws Exception {
//        String identity = "12345";
//        int type = MParticle.IdentityType.CustomerId.getValue();
//        MParticleUser user = MParticle.getInstance().Identity().getCurrentUser();
//        IdentityApiRequest request = IdentityApiRequest.withEmptyUser()
//            .userIdentity(MParticle.IdentityType.CustomerId, "12345")
//            .build();
//
//        MParticleCordovaPlugin plugin = new MParticleCordovaPlugin();
//        JSONArray array = new JSONArray();
//        array.put(user.getId());
//        array.put(identity);
//        array.put(type);
//
//        plugin.setUserAttribute(array);
//
//        Mockito.verify(MParticle.getInstance().Identity().modify(request));
//    }
}