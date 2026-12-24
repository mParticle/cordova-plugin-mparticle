#import <Cordova/Cordova.h>
@import mParticle_Apple_SDK;
@import mParticle_Apple_SDK_ObjC;
@import RoktContracts;

@interface MParticle (MPWrapperAutoScreenSPI)
- (void)mp_reportWrapperRoute:(nullable NSString *)screenName
                     routeKey:(nullable NSString *)routeKey
                   attributes:(nullable NSDictionary<NSString *, id> *)attributes
               hostController:(UIViewController *)hostController;
- (BOOL)mp_isAutoScreenTrackingActive;
- (nullable id)mp_addAutoScreenEnabledObserver:(void (^)(BOOL active))observer;
- (void)mp_removeAutoScreenEnabledObserver:(nullable id)token;
@end

@interface MPRokt (MPWrapperAutoScreenSPI)
- (void)mp_selectPlacements:(NSString *)identifier
                 attributes:(nullable NSDictionary<NSString *, NSString *> *)attributes
              embeddedViews:(nullable NSDictionary<NSString *, RoktEmbeddedView *> *)embeddedViews
                     config:(nullable RoktConfig *)config
                    onEvent:(nullable void (^)(RoktEvent * _Nonnull))onEvent
                   routeKey:(nullable NSString *)routeKey;
@end

static void MPRunOnMainThread(dispatch_block_t block) {
    if ([NSThread isMainThread]) {
        block();
    } else {
        dispatch_async(dispatch_get_main_queue(), block);
    }
}

static NSString *MPNonBlankRouteKey(id rawRouteKey) {
    if (![rawRouteKey isKindOfClass:[NSString class]]) {
        return nil;
    }
    NSString *key = (NSString *)rawRouteKey;
    static NSCharacterSet *blankChars = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        NSMutableCharacterSet *set = [[NSCharacterSet whitespaceAndNewlineCharacterSet] mutableCopy];
        [set addCharactersInString:@"\uFEFF"];
        blankChars = [set copy];
    });
    NSString *trimmed = [key stringByTrimmingCharactersInSet:blankChars];
    return trimmed.length > 0 ? key : nil;
}

@interface CDVMParticle : CDVPlugin
@property (nonatomic, copy, nullable) NSString *autoScreenObserverCallbackId;
@property (nonatomic, strong, nullable) id autoScreenObserverToken;
@property (nonatomic, strong, nullable) NSNumber *lastSentAutoScreenEnabled;
@end

@implementation CDVMParticle

- (void)pluginInitialize {
    [MParticle _setWrapperSdk_internal:MPWrapperSdkCordova version:@"5.0.3"];
}

- (void)logEvent:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSString *eventName = [command.arguments objectAtIndex:0];
        NSInteger type = [[command.arguments objectAtIndex:1] intValue];
        NSDictionary *attributes = [command.arguments objectAtIndex:2];
        
        [[MParticle sharedInstance] logEvent:eventName eventType:type eventInfo:attributes];
        
        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)logMPEvent:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSMutableDictionary *serializedEvent = [command.arguments objectAtIndex:0];
        
        MPEvent *event = [CDVMParticle MPEvent:serializedEvent];
        
        [[MParticle sharedInstance] logEvent:event];
        
        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)logCommerceEvent:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSMutableDictionary *serializedCommerceEvent = [command.arguments objectAtIndex:0];
        
        MPCommerceEvent *commerceEvent = [CDVMParticle MPCommerceEvent:serializedCommerceEvent];
        
        [[MParticle sharedInstance] logEvent:commerceEvent];
        
        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)logScreenEvent:(CDVInvokedUrlCommand*)command {
    MPRunOnMainThread(^{
        id rawScreenName = command.arguments.count > 0 ? [command.arguments objectAtIndex:0] : nil;
        id rawAttributes = command.arguments.count > 1 ? [command.arguments objectAtIndex:1] : nil;
        NSString *screenName = [rawScreenName isKindOfClass:[NSString class]] ? rawScreenName : nil;
        NSDictionary *attributes = [rawAttributes isKindOfClass:[NSDictionary class]] ? rawAttributes : nil;

        if (screenName.length > 0) {
            [[MParticle sharedInstance] logScreen:screenName eventInfo:attributes];
        }

        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    });
}

- (void)onReset {
    MPRunOnMainThread(^{
        [self releaseAutoScreenObserverCallback];
    });
    [super onReset];
}

- (void)dispose {
    MPRunOnMainThread(^{
        [self releaseAutoScreenObserverCallback];
    });
    [super dispose];
}

- (void)releaseAutoScreenObserverCallback {
    NSString *callbackId = self.autoScreenObserverCallbackId;
    id token = self.autoScreenObserverToken;
    self.autoScreenObserverCallbackId = nil;
    self.autoScreenObserverToken = nil;
    self.lastSentAutoScreenEnabled = nil;

    if (token != nil) {
        MParticle *target = [MParticle sharedInstance];
        if (target != nil && [target respondsToSelector:@selector(mp_removeAutoScreenEnabledObserver:)]) {
            [target mp_removeAutoScreenEnabledObserver:token];
        }
    }
    if (callbackId != nil) {
        CDVPluginResult *releaseResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_NO_RESULT];
        [releaseResult setKeepCallbackAsBool:NO];
        [self.commandDelegate sendPluginResult:releaseResult callbackId:callbackId];
    }
}

- (void)sendCurrentAutoScreenStateForCallbackId:(NSString *)callbackId instance:(MParticle *)instance {
    if (![self.autoScreenObserverCallbackId isEqualToString:callbackId]) {
        return;
    }
    BOOL active = NO;
    if (instance != nil && [instance respondsToSelector:@selector(mp_isAutoScreenTrackingActive)]) {
        active = [instance mp_isAutoScreenTrackingActive];
    }
    if (self.lastSentAutoScreenEnabled != nil && [self.lastSentAutoScreenEnabled boolValue] == active) {
        return;
    }
    self.lastSentAutoScreenEnabled = @(active);
    CDVPluginResult *result = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK messageAsBool:active];
    [result setKeepCallbackAsBool:YES];
    [self.commandDelegate sendPluginResult:result callbackId:callbackId];
}

- (void)observeAutoScreenEnabled:(CDVInvokedUrlCommand*)command {
    MPRunOnMainThread(^{
        [self releaseAutoScreenObserverCallback];

        MParticle *mp = [MParticle sharedInstance];
        if (mp == nil ||
            ![mp respondsToSelector:@selector(mp_addAutoScreenEnabledObserver:)] ||
            ![mp respondsToSelector:@selector(mp_removeAutoScreenEnabledObserver:)] ||
            ![mp respondsToSelector:@selector(mp_isAutoScreenTrackingActive)]) {
            CDVPluginResult *err = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR
                                                     messageAsString:@"Auto-screen enabled observer SPI unavailable"];
            [self.commandDelegate sendPluginResult:err callbackId:command.callbackId];
            return;
        }

        NSString *callbackId = [command.callbackId copy];
        self.autoScreenObserverCallbackId = callbackId;
        __weak typeof(self) weakSelf = self;
        id token = [mp mp_addAutoScreenEnabledObserver:^(BOOL active) {
            (void)active;
            MPRunOnMainThread(^{
                __strong typeof(weakSelf) strongSelf = weakSelf;
                if (strongSelf == nil) {
                    return;
                }
                [strongSelf sendCurrentAutoScreenStateForCallbackId:callbackId
                                                           instance:[MParticle sharedInstance]];
            });
        }];
        if (token == nil) {
            if ([self.autoScreenObserverCallbackId isEqualToString:callbackId]) {
                self.autoScreenObserverCallbackId = nil;
                self.lastSentAutoScreenEnabled = nil;
            }
            CDVPluginResult *err = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR
                                                     messageAsString:@"Failed to register auto-screen enabled observer"];
            [self.commandDelegate sendPluginResult:err callbackId:callbackId];
            return;
        }

        self.autoScreenObserverToken = token;

        [self sendCurrentAutoScreenStateForCallbackId:callbackId instance:mp];
    });
}

- (void)reportWrapperRoute:(CDVInvokedUrlCommand*)command {
    MPRunOnMainThread(^{
        id rawScreenName = command.arguments.count > 0 ? [command.arguments objectAtIndex:0] : nil;
        id rawRouteKey = command.arguments.count > 1 ? [command.arguments objectAtIndex:1] : nil;
        id rawAttributes = command.arguments.count > 2 ? [command.arguments objectAtIndex:2] : nil;
        NSString *screenName = [rawScreenName isKindOfClass:[NSString class]] ? rawScreenName : nil;
        NSString *routeKey = MPNonBlankRouteKey(rawRouteKey);
        NSDictionary *attributes = [rawAttributes isKindOfClass:[NSDictionary class]] ? rawAttributes : nil;

        MParticle *mp = [MParticle sharedInstance];
        UIViewController *hostController = self.viewController;
        if (mp != nil && hostController != nil && [mp respondsToSelector:@selector(mp_reportWrapperRoute:routeKey:attributes:hostController:)]) {
            [mp mp_reportWrapperRoute:screenName
                             routeKey:routeKey
                           attributes:attributes
                       hostController:hostController];
        }

        CDVPluginResult *pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    });
}

- (void)setATTStatus:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSInteger status = [[command.arguments objectAtIndex:0] intValue];
        NSNumber *timestamp = [command.arguments objectAtIndex:1];
        
        [[MParticle sharedInstance] setATTStatus:status withATTStatusTimestampMillis:timestamp];
        
        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)addGDPRConsentState:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSMutableDictionary *serializedConsent = [command.arguments objectAtIndex:0];
        NSString *purpose = [command.arguments objectAtIndex:1];
        
        MPGDPRConsent *consent = [CDVMParticle MPGDPRConsent:serializedConsent];
        @synchronized (self) {
            MParticleUser *currentUser = [MParticle sharedInstance].identity.currentUser;
            if (currentUser != nil) {
                MPConsentState *consentState = currentUser.consentState ?: [[MPConsentState alloc] init];
                [consentState addGDPRConsentState:consent purpose:purpose];
                currentUser.consentState = consentState;
            }
        }

        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)removeGDPRConsentState:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSString *purpose = [command.arguments objectAtIndex:0];
        
        @synchronized (self) {
            MParticleUser *currentUser = [MParticle sharedInstance].identity.currentUser;
            MPConsentState *consentState = currentUser.consentState;
            if (consentState != nil) {
                [consentState removeGDPRConsentStateWithPurpose:purpose];
                currentUser.consentState = consentState;
            }
        }
        
        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)addCCPAConsentState:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSMutableDictionary *serializedConsent = [command.arguments objectAtIndex:0];
        
        MPCCPAConsent *consent = [CDVMParticle MPCCPAConsent:serializedConsent];
        @synchronized (self) {
            MParticleUser *currentUser = [MParticle sharedInstance].identity.currentUser;
            if (currentUser != nil) {
                MPConsentState *consentState = currentUser.consentState ?: [[MPConsentState alloc] init];
                [consentState setCCPAConsentState:consent];
                currentUser.consentState = consentState;
            }
        }

        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)removeCCPAConsentState:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        @synchronized (self) {
            MParticleUser *currentUser = [MParticle sharedInstance].identity.currentUser;
            MPConsentState *consentState = currentUser.consentState;
            if (consentState != nil) {
                [consentState removeCCPAConsentState];
                currentUser.consentState = consentState;
            }
        }
        
        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)setUserAttribute:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSString *userId = [command.arguments objectAtIndex:0];
        NSString *key = [command.arguments objectAtIndex:1];
        NSString *value = [command.arguments objectAtIndex:2];
        MParticleUser *selectedUser = [[[MParticle sharedInstance] identity] getUser:[NSNumber numberWithLong:userId.longLongValue]];
        
        if (selectedUser != nil) {
            [selectedUser setUserAttribute:key value:value];
        }
        
        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)setUserAttributeArray:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSString *userId = [command.arguments objectAtIndex:0];
        NSString *key = [command.arguments objectAtIndex:1];
        NSArray *values = [command.arguments objectAtIndex:2];
        MParticleUser *selectedUser = [[[MParticle sharedInstance] identity] getUser:[NSNumber numberWithLong:userId.longLongValue]];
        
        if (selectedUser != nil) {
            [selectedUser setUserAttributeList:key values:values];
        }
        
        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)setUserTag:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSString *userId = [command.arguments objectAtIndex:0];
        NSString *tag = [command.arguments objectAtIndex:1];
        MParticleUser *selectedUser = [[[MParticle sharedInstance] identity] getUser:[NSNumber numberWithLong:userId.longLongValue]];
        
        if (selectedUser != nil) {
            [selectedUser setUserTag:tag];
        }
        
        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)removeUserAttribute:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSString *userId = [command.arguments objectAtIndex:0];
        NSString *key = [command.arguments objectAtIndex:1];
        MParticleUser *selectedUser = [[[MParticle sharedInstance] identity] getUser:[NSNumber numberWithLong:userId.longLongValue]];
        
        if (selectedUser != nil) {
            [selectedUser removeUserAttribute:key];
        }
        
        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)identify:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSMutableDictionary *serializedrequest = [command.arguments objectAtIndex:0];
        MPIdentityApiRequest *request = [CDVMParticle MPIdentityApiRequest:serializedrequest];
        
        [[[MParticle sharedInstance] identity] identify:request completion:^(MPIdentityApiResult * _Nullable apiResult, NSError * _Nullable error) {
            CDVPluginResult *pluginResult = nil;
            NSMutableDictionary *cordovaError;
            if (error) {
                cordovaError = [[NSMutableDictionary alloc] initWithCapacity:4];
                
                if ([NSNumber numberWithInteger:error.code] != nil) {
                    [cordovaError setObject:[NSNumber numberWithInteger:error.code] forKey:@"httpCode"];
                }
                if (error.localizedDescription != nil) {
                    [cordovaError setObject:error.localizedDescription forKey:@"message"];
                }
                
                pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR messageAsDictionary:cordovaError];
                [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
            } else {
                pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK messageAsString:apiResult.user.userId.stringValue];
                [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
            }
        }];
    }];
}

- (void)login:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSMutableDictionary *serializedrequest = [command.arguments objectAtIndex:0];
        MPIdentityApiRequest *request = [CDVMParticle MPIdentityApiRequest:serializedrequest];
        
        [[[MParticle sharedInstance] identity] login:request completion:^(MPIdentityApiResult * _Nullable apiResult, NSError * _Nullable error) {
            CDVPluginResult *pluginResult = nil;
            NSMutableDictionary *cordovaError;
            if (error) {
                cordovaError = [[NSMutableDictionary alloc] initWithCapacity:4];
                
                if ([NSNumber numberWithInteger:error.code] != nil) {
                    [cordovaError setObject:[NSNumber numberWithInteger:error.code] forKey:@"httpCode"];
                }
                if (error.localizedDescription != nil) {
                    [cordovaError setObject:error.localizedDescription forKey:@"message"];
                }
                
                pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR messageAsDictionary:cordovaError];
                [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
            } else {
                pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK messageAsString:apiResult.user.userId.stringValue];
                [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
            }
        }];
    }];
}

- (void)logout:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSMutableDictionary *serializedrequest = [command.arguments objectAtIndex:0];
        MPIdentityApiRequest *request = [CDVMParticle MPIdentityApiRequest:serializedrequest];
        
        [[[MParticle sharedInstance] identity] logout:request completion:^(MPIdentityApiResult * _Nullable apiResult, NSError * _Nullable error) {
            CDVPluginResult *pluginResult = nil;
            NSMutableDictionary *cordovaError;
            if (error) {
                cordovaError = [[NSMutableDictionary alloc] initWithCapacity:4];
                
                if ([NSNumber numberWithInteger:error.code] != nil) {
                    [cordovaError setObject:[NSNumber numberWithInteger:error.code] forKey:@"httpCode"];
                }
                if (error.localizedDescription != nil) {
                    [cordovaError setObject:error.localizedDescription forKey:@"message"];
                }
                
                pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR messageAsDictionary:cordovaError];
                [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
            } else {
                pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK messageAsString:apiResult.user.userId.stringValue];
                [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
            }
        }];
    }];
}

- (void)modify:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSMutableDictionary *serializedrequest = [command.arguments objectAtIndex:0];
        MPIdentityApiRequest *request = [CDVMParticle MPIdentityApiRequest:serializedrequest];
        
        [[[MParticle sharedInstance] identity] modify:request completion:^(MPIdentityApiResult * _Nullable apiResult, NSError * _Nullable error) {
            CDVPluginResult *pluginResult = nil;
            NSMutableDictionary *cordovaError;
            if (error) {
                cordovaError = [[NSMutableDictionary alloc] initWithCapacity:4];
                
                if ([NSNumber numberWithInteger:error.code] != nil) {
                    [cordovaError setObject:[NSNumber numberWithInteger:error.code] forKey:@"httpCode"];
                }
                if (error.localizedDescription != nil) {
                    [cordovaError setObject:error.localizedDescription forKey:@"message"];
                }
                
                pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR messageAsDictionary:cordovaError];
                [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
            } else {
                pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK messageAsString:apiResult.user.userId.stringValue];
                [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
            }
        }];
    }];
}

- (void)getCurrentUser:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        CDVPluginResult *pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK messageAsString:[[[MParticle sharedInstance] identity] currentUser].userId.stringValue];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)getUserIdentities:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSNumber *userId = [command.arguments objectAtIndex:0];
        
        MParticleUser *selectedUser = [[[MParticle sharedInstance] identity] getUser:userId];
        
        // Convert the identities dictionary to use string keys instead of enum values
        NSDictionary *identities = [selectedUser identities];
        NSMutableDictionary *convertedIdentities = [NSMutableDictionary dictionary];
        
        [identities enumerateKeysAndObjectsUsingBlock:^(NSNumber *key, id value, BOOL *stop) {
            NSString *stringKey = [CDVMParticle StringFromIdentityType:(MPIdentity)key.intValue];
            if (stringKey) {
                convertedIdentities[stringKey] = value;
            }
        }];
        
        CDVPluginResult *pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK messageAsDictionary:convertedIdentities];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (RoktConfig *)buildRoktConfigFromDict:(NSDictionary *)configDict {
    if (configDict == nil || [configDict isKindOfClass:[NSNull class]] || configDict.count == 0) {
        return nil;
    }

    RoktConfigBuilder *builder = [[RoktConfigBuilder alloc] init];
    BOOL isConfigEmpty = YES;

    NSString *colorModeStr = configDict[@"colorMode"][@"value"];
    if (colorModeStr) {
        isConfigEmpty = NO;
        if ([colorModeStr isEqualToString:@"LIGHT"]) {
            [builder colorMode:RoktColorModeLight];
        } else if ([colorModeStr isEqualToString:@"DARK"]) {
            [builder colorMode:RoktColorModeDark];
        } else {
            [builder colorMode:RoktColorModeSystem];
        }
    }

    NSDictionary *cacheConfigDict = configDict[@"cacheConfig"];
    if (cacheConfigDict) {
        isConfigEmpty = NO;
        NSNumber *cacheDuration = cacheConfigDict[@"cacheDurationInSeconds"];
        if (!cacheDuration) {
            cacheDuration = @0;
        }
        NSDictionary *cacheAttrs = cacheConfigDict[@"cacheAttributes"];
        RoktCacheConfig *cacheConfig = [[RoktCacheConfig alloc] initWithCacheDuration:[cacheDuration doubleValue]
                                                                      cacheAttributes:cacheAttrs ?: @{}];
        [builder cacheConfig:cacheConfig];
    }

    return isConfigEmpty ? nil : [builder build];
}

- (void)selectPlacements:(CDVInvokedUrlCommand*)command {
    MPRunOnMainThread(^{
        id rawIdentifier = command.arguments.count > 0 ? [command.arguments objectAtIndex:0] : nil;
        id rawAttributes = command.arguments.count > 1 ? [command.arguments objectAtIndex:1] : nil;
        id rawConfigDict = command.arguments.count > 2 ? [command.arguments objectAtIndex:2] : nil;
        id rawRouteKey = command.arguments.count > 3 ? [command.arguments objectAtIndex:3] : nil;

        NSString *identifier = [rawIdentifier isKindOfClass:[NSString class]] ? rawIdentifier : nil;
        if (identifier == nil) {
            CDVPluginResult *err = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR
                                                     messageAsString:@"identifier must be a string"];
            [self.commandDelegate sendPluginResult:err callbackId:command.callbackId];
            return;
        }
        NSDictionary *attributes = [rawAttributes isKindOfClass:[NSDictionary class]] ? rawAttributes : nil;
        NSDictionary *configDict = [rawConfigDict isKindOfClass:[NSDictionary class]] ? rawConfigDict : nil;
        NSString *routeKey = MPNonBlankRouteKey(rawRouteKey);

        RoktConfig *config = [self buildRoktConfigFromDict:configDict];
        MPRokt *rokt = [MParticle sharedInstance].rokt;

        if (routeKey != nil && [rokt respondsToSelector:@selector(mp_selectPlacements:attributes:embeddedViews:config:onEvent:routeKey:)]) {
            [rokt mp_selectPlacements:identifier
                           attributes:attributes
                        embeddedViews:nil
                               config:config
                              onEvent:nil
                             routeKey:routeKey];
        } else {
            [rokt selectPlacements:identifier
                        attributes:attributes
                     embeddedViews:nil
                            config:config
                           onEvent:nil];
        }

        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    });
}

- (void)selectShoppableAds:(CDVInvokedUrlCommand*)command {
    MPRunOnMainThread(^{
        id rawIdentifier = command.arguments.count > 0 ? [command.arguments objectAtIndex:0] : nil;
        id rawAttributes = command.arguments.count > 1 ? [command.arguments objectAtIndex:1] : nil;
        id rawConfigDict = command.arguments.count > 2 ? [command.arguments objectAtIndex:2] : nil;

        NSString *identifier = [rawIdentifier isKindOfClass:[NSString class]] ? rawIdentifier : nil;
        if (identifier == nil) {
            CDVPluginResult *err = [CDVPluginResult resultWithStatus:CDVCommandStatus_ERROR
                                                     messageAsString:@"identifier must be a string"];
            [self.commandDelegate sendPluginResult:err callbackId:command.callbackId];
            return;
        }
        NSDictionary *attributes = [rawAttributes isKindOfClass:[NSDictionary class]] ? rawAttributes : nil;
        NSDictionary *configDict = [rawConfigDict isKindOfClass:[NSDictionary class]] ? rawConfigDict : nil;

        RoktConfig *config = [self buildRoktConfigFromDict:configDict];

        [[MParticle sharedInstance].rokt selectShoppableAds:identifier
                                                attributes:attributes
                                                    config:config
                                                   onEvent:nil];

        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    });
}

- (void)purchaseFinalized:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSString *identifier = [command.arguments objectAtIndex:0];
        NSString *catalogItemId = [command.arguments objectAtIndex:1];
        BOOL success = [[command.arguments objectAtIndex:2] boolValue];

        [[MParticle sharedInstance].rokt purchaseFinalized:identifier
                                            catalogItemId:catalogItemId
                                                  success:success];

        CDVPluginResult* pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)setSessionId:(CDVInvokedUrlCommand*)command {
    MPRunOnMainThread(^{
        id rawSessionId = command.arguments.count > 0 ? [command.arguments objectAtIndex:0] : nil;
        NSString *sessionId = [rawSessionId isKindOfClass:[NSString class]] ? rawSessionId : nil;
        if (sessionId.length > 0) {
            [[MParticle sharedInstance].rokt setSessionId:sessionId];
        }
        CDVPluginResult *pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    });
}

- (void)getSessionId:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSString *sessionId = [[MParticle sharedInstance].rokt getSessionId];
        CDVPluginResult *pluginResult;
        if (sessionId) {
            pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK messageAsString:sessionId];
        } else {
            pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK];
        }
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (void)handleURLCallback:(CDVInvokedUrlCommand*)command {
    [self.commandDelegate runInBackground:^{
        NSString *urlString = [command.arguments objectAtIndex:0];
        BOOL handled = NO;
        if (urlString.length > 0) {
            NSURL *url = [NSURL URLWithString:urlString];
            if (url) {
                handled = [[MParticle sharedInstance].rokt handleURLCallback:url];
            }
        }
        CDVPluginResult *pluginResult = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK messageAsBool:handled];
        [self.commandDelegate sendPluginResult:pluginResult callbackId:command.callbackId];
    }];
}

- (NSDictionary *)dictionaryFromRoktEvent:(RoktEvent *)event {
    NSMutableDictionary *dict = [NSMutableDictionary dictionary];

    if ([event isKindOfClass:[RoktInitComplete class]]) {
        dict[@"event"] = @"InitComplete";
        dict[@"success"] = @(((RoktInitComplete *)event).success);
    } else if ([event isKindOfClass:[RoktShowLoadingIndicator class]]) {
        dict[@"event"] = @"ShowLoadingIndicator";
    } else if ([event isKindOfClass:[RoktHideLoadingIndicator class]]) {
        dict[@"event"] = @"HideLoadingIndicator";
    } else if ([event isKindOfClass:[RoktPlacementInteractive class]]) {
        dict[@"event"] = @"PlacementInteractive";
        dict[@"placementId"] = ((RoktPlacementInteractive *)event).identifier ?: [NSNull null];
    } else if ([event isKindOfClass:[RoktPlacementReady class]]) {
        dict[@"event"] = @"PlacementReady";
        dict[@"placementId"] = ((RoktPlacementReady *)event).identifier ?: [NSNull null];
    } else if ([event isKindOfClass:[RoktPlacementClosed class]]) {
        dict[@"event"] = @"PlacementClosed";
        dict[@"placementId"] = ((RoktPlacementClosed *)event).identifier ?: [NSNull null];
    } else if ([event isKindOfClass:[RoktPlacementCompleted class]]) {
        dict[@"event"] = @"PlacementCompleted";
        dict[@"placementId"] = ((RoktPlacementCompleted *)event).identifier ?: [NSNull null];
    } else if ([event isKindOfClass:[RoktPlacementFailure class]]) {
        dict[@"event"] = @"PlacementFailure";
        dict[@"placementId"] = ((RoktPlacementFailure *)event).identifier ?: [NSNull null];
    } else if ([event isKindOfClass:[RoktOfferEngagement class]]) {
        dict[@"event"] = @"OfferEngagement";
        dict[@"placementId"] = ((RoktOfferEngagement *)event).identifier ?: [NSNull null];
    } else if ([event isKindOfClass:[RoktPositiveEngagement class]]) {
        dict[@"event"] = @"PositiveEngagement";
        dict[@"placementId"] = ((RoktPositiveEngagement *)event).identifier ?: [NSNull null];
    } else if ([event isKindOfClass:[RoktFirstPositiveEngagement class]]) {
        dict[@"event"] = @"FirstPositiveEngagement";
        dict[@"placementId"] = ((RoktFirstPositiveEngagement *)event).identifier ?: [NSNull null];
    } else if ([event isKindOfClass:[RoktOpenUrl class]]) {
        RoktOpenUrl *openUrl = (RoktOpenUrl *)event;
        dict[@"event"] = @"OpenUrl";
        dict[@"placementId"] = openUrl.identifier ?: [NSNull null];
        dict[@"url"] = openUrl.url ?: @"";
    } else if ([event isKindOfClass:[RoktEmbeddedSizeChanged class]]) {
        RoktEmbeddedSizeChanged *sized = (RoktEmbeddedSizeChanged *)event;
        dict[@"event"] = @"EmbeddedSizeChanged";
        dict[@"placementId"] = sized.identifier;
        dict[@"updatedHeight"] = @(sized.updatedHeight);
    } else if ([event isKindOfClass:[RoktCartItemInstantPurchaseInitiated class]]) {
        RoktCartItemInstantPurchaseInitiated *initiated = (RoktCartItemInstantPurchaseInitiated *)event;
        dict[@"event"] = @"CartItemInstantPurchaseInitiated";
        dict[@"placementId"] = initiated.identifier;
        dict[@"catalogItemId"] = initiated.catalogItemId;
        dict[@"cartItemId"] = initiated.cartItemId;
    } else if ([event isKindOfClass:[RoktCartItemInstantPurchase class]]) {
        RoktCartItemInstantPurchase *purchase = (RoktCartItemInstantPurchase *)event;
        dict[@"event"] = @"CartItemInstantPurchase";
        dict[@"placementId"] = purchase.identifier;
        dict[@"cartItemId"] = purchase.cartItemId;
        dict[@"catalogItemId"] = purchase.catalogItemId;
        dict[@"currency"] = purchase.currency;
        dict[@"description"] = [purchase description] ?: @"";
        dict[@"providerData"] = purchase.providerData;
        dict[@"linkedProductId"] = purchase.linkedProductId ?: [NSNull null];
        dict[@"name"] = purchase.name ?: [NSNull null];
        dict[@"quantity"] = purchase.quantity ?: [NSNull null];
        dict[@"totalPrice"] = purchase.totalPrice ?: [NSNull null];
        dict[@"unitPrice"] = purchase.unitPrice ?: [NSNull null];
    } else if ([event isKindOfClass:[RoktCartItemInstantPurchaseFailure class]]) {
        RoktCartItemInstantPurchaseFailure *failure = (RoktCartItemInstantPurchaseFailure *)event;
        dict[@"event"] = @"CartItemInstantPurchaseFailure";
        dict[@"placementId"] = failure.identifier;
        dict[@"catalogItemId"] = failure.catalogItemId;
        dict[@"cartItemId"] = failure.cartItemId;
        dict[@"error"] = failure.error ?: [NSNull null];
    } else if ([event isKindOfClass:[RoktInstantPurchaseDismissal class]]) {
        dict[@"event"] = @"InstantPurchaseDismissal";
        dict[@"placementId"] = ((RoktInstantPurchaseDismissal *)event).identifier;
    } else if ([event isKindOfClass:[RoktCartItemDevicePay class]]) {
        RoktCartItemDevicePay *devicePay = (RoktCartItemDevicePay *)event;
        dict[@"event"] = @"CartItemDevicePay";
        dict[@"placementId"] = devicePay.identifier;
        dict[@"catalogItemId"] = devicePay.catalogItemId;
        dict[@"cartItemId"] = devicePay.cartItemId;
        dict[@"paymentProvider"] = devicePay.paymentProvider;
    } else {
        dict[@"event"] = NSStringFromClass([event class]);
    }

    return dict;
}

- (void)roktEvents:(CDVInvokedUrlCommand*)command {
    NSString *identifier = [command.arguments objectAtIndex:0];
    NSString *callbackId = command.callbackId;
    __weak __typeof(self) weakSelf = self;

    [[MParticle sharedInstance].rokt events:identifier onEvent:^(RoktEvent * _Nonnull event) {
        __typeof(self) strongSelf = weakSelf;
        if (!strongSelf) { return; }
        NSDictionary *eventDict = [strongSelf dictionaryFromRoktEvent:event];
        CDVPluginResult *result = [CDVPluginResult resultWithStatus:CDVCommandStatus_OK messageAsDictionary:eventDict];
        [result setKeepCallback:@YES];
        [strongSelf.commandDelegate sendPluginResult:result callbackId:callbackId];
    }];
}

typedef NS_ENUM(NSUInteger, MPCDVCommerceEventAction) {
    MPCDVCommerceEventActionAddToCart = 1,
    MPCDVCommerceEventActionRemoveFromCart,
    MPCDVCommerceEventActionCheckout,
    MPCDVCommerceEventActionCheckoutOptions,
    MPCDVCommerceEventActionClick,
    MPCDVCommerceEventActionViewDetail,
    MPCDVCommerceEventActionPurchase,
    MPCDVCommerceEventActionRefund,
    MPCDVCommerceEventActionAddToWishList,
    MPCDVCommerceEventActionRemoveFromWishlist
};

+ (MPCommerceEventAction)MPCommerceEventAction:(NSNumber *)json {
    int actionInt = [json intValue];
    MPCommerceEventAction action;
    switch (actionInt) {
        case MPCDVCommerceEventActionAddToCart:
            action = MPCommerceEventActionAddToCart;
            break;
            
        case MPCDVCommerceEventActionRemoveFromCart:
            action = MPCommerceEventActionRemoveFromCart;
            break;
            
        case MPCDVCommerceEventActionCheckout:
            action = MPCommerceEventActionCheckout;
            break;
            
        case MPCDVCommerceEventActionCheckoutOptions:
            action = MPCommerceEventActionCheckoutOptions;
            break;
            
        case MPCDVCommerceEventActionClick:
            action = MPCommerceEventActionClick;
            break;
            
        case MPCDVCommerceEventActionViewDetail:
            action = MPCommerceEventActionViewDetail;
            break;
            
        case MPCDVCommerceEventActionPurchase:
            action = MPCommerceEventActionPurchase;
            break;
            
        case MPCDVCommerceEventActionRefund:
            action = MPCommerceEventActionRefund;
            break;
            
        case MPCDVCommerceEventActionAddToWishList:
            action = MPCommerceEventActionAddToWishList;
            break;
            
        case MPCDVCommerceEventActionRemoveFromWishlist:
            action = MPCommerceEventActionRemoveFromWishlist;
            break;
            
        default:
            action = MPCommerceEventActionAddToCart;
            NSAssert(NO, @"Invalid commerce event action");
            break;
    }
    return action;
}

+ (MPCommerceEvent *)MPCommerceEvent:(NSMutableDictionary *)json {
    BOOL isProductAction = json[@"productActionType"] != nil;
    BOOL isPromotion = json[@"promotionActionType"] != nil;
    BOOL isImpression = json[@"impressions"] != nil;
    BOOL isValid = isProductAction || isPromotion || isImpression;
    
    MPCommerceEvent *commerceEvent = nil;
    if (!isValid) {
        NSAssert(NO, @"Invalid commerce event");
        return commerceEvent;
    }
    
    if (isProductAction) {
        MPCommerceEventAction action = [CDVMParticle MPCommerceEventAction:json[@"productActionType"]];
        commerceEvent = [[MPCommerceEvent alloc] initWithAction:action];
    }
    else if (isPromotion) {
        MPPromotionContainer *promotionContainer = [CDVMParticle MPPromotionContainer:json];
        commerceEvent = [[MPCommerceEvent alloc] initWithPromotionContainer:promotionContainer];
    }
    else {
        commerceEvent = [[MPCommerceEvent alloc] initWithImpressionName:nil product:nil];
    }
    
    commerceEvent.checkoutOptions = json[@"checkoutOptions"];
    commerceEvent.currency = json[@"currency"];
    commerceEvent.productListName = json[@"productActionListName"];
    commerceEvent.productListSource = json[@"productActionListSource"];
    commerceEvent.screenName = json[@"screenName"];
    commerceEvent.transactionAttributes = [CDVMParticle MPTransactionAttributes:json[@"transactionAttributes"]];\
    if (json[@"productActionType"] != nil) {
        commerceEvent.action = [CDVMParticle MPCommerceEventAction:json[@"productActionType"]];
    }
    if (json[@"checkoutStep"] != nil) {
        commerceEvent.checkoutStep = [json[@"checkoutStep"] intValue];
    }
    commerceEvent.nonInteractive = [json[@"nonInteractive"] boolValue];
    if (json[@"shouldUploadEvent"] != nil) {
        commerceEvent.shouldUploadEvent = [json[@"shouldUploadEvent"] boolValue];
    }
    if (json[@"customAttributes"] != nil) {
        commerceEvent.customAttributes = json[@"customAttributes"];
    }
    
    NSMutableArray *products = [NSMutableArray array];
    NSArray *jsonProducts = json[@"products"];
    [jsonProducts enumerateObjectsUsingBlock:^(id  _Nonnull obj, NSUInteger idx, BOOL * _Nonnull stop) {
        MPProduct *product = [CDVMParticle MPProduct:obj];
        [products addObject:product];
    }];
    [commerceEvent addProducts:products];
    
    NSArray *jsonImpressions = json[@"impressions"];
    [jsonImpressions enumerateObjectsUsingBlock:^(NSDictionary *jsonImpression, NSUInteger idx, BOOL * _Nonnull stop) {
        NSString *listName = jsonImpression[@"impressionListName"];
        NSArray *jsonProducts = jsonImpression[@"products"];
        [jsonProducts enumerateObjectsUsingBlock:^(id  _Nonnull jsonProduct, NSUInteger idx, BOOL * _Nonnull stop) {
            MPProduct *product = [CDVMParticle MPProduct:jsonProduct];
            [commerceEvent addImpression:product listName:listName];
        }];
    }];
    
    return commerceEvent;
}

+ (MPPromotionContainer *)MPPromotionContainer:(NSMutableDictionary *)json {
    MPPromotionAction promotionAction = [json[@"promotionActionType"] intValue] == 0 ? MPPromotionActionView : MPPromotionActionClick;
    MPPromotionContainer *promotionContainer = [[MPPromotionContainer alloc] initWithAction:promotionAction promotion:nil];
    NSArray *jsonPromotions = json[@"promotions"];
    [jsonPromotions enumerateObjectsUsingBlock:^(id  _Nonnull obj, NSUInteger idx, BOOL * _Nonnull stop) {
        MPPromotion *promotion = [CDVMParticle MPPromotion:obj];
        [promotionContainer addPromotion:promotion];
    }];
    
    return promotionContainer;
}

+ (MPPromotion *)MPPromotion:(NSMutableDictionary *)json {
    MPPromotion *promotion = [[MPPromotion alloc] init];
    promotion.creative = json[@"creative"];
    promotion.name = json[@"name"];
    promotion.position = json[@"position"];
    promotion.promotionId = json[@"id"];
    return promotion;
}

+ (MPTransactionAttributes *)MPTransactionAttributes:(NSMutableDictionary *)json {
    MPTransactionAttributes *transactionAttributes = [[MPTransactionAttributes alloc] init];
    transactionAttributes.affiliation = json[@"affiliation"];
    transactionAttributes.couponCode = json[@"couponCode"];
    transactionAttributes.shipping = json[@"shipping"];
    transactionAttributes.tax = json[@"tax"];
    transactionAttributes.revenue = json[@"revenue"];
    transactionAttributes.transactionId = json[@"transactionId"];
    return transactionAttributes;
}

+ (MPProduct *)MPProduct:(NSMutableDictionary *)json {
    MPProduct *product = [[MPProduct alloc] init];
    product.brand = json[@"brand"];
    product.category = json[@"category"];
    product.couponCode = json[@"couponCode"];
    product.name = json[@"name"];
    product.price = json[@"price"];
    product.sku = json[@"sku"];
    product.variant = json[@"variant"];
    product.position = [json[@"position"] intValue];
    product.quantity = json[@"quantity"] ?: @1;
    NSDictionary *jsonAttributes = json[@"customAttributes"];
    for (NSString *key in jsonAttributes) {
        NSString *value = jsonAttributes[key];
        [product setObject:value forKeyedSubscript:key];
    }
    return product;
}

+ (MPEvent *)MPEvent:(NSMutableDictionary *)json {
    MPEvent *event = [[MPEvent alloc] init];
    event.category = json[@"category"];
    event.duration = json[@"duration"];
    event.endTime = json[@"endTime"];
    event.customAttributes = json[@"info"];
    event.name = json[@"name"];
    event.startTime = json[@"startTime"];
    event.type = [json[@"type"] integerValue];
    if (json[@"shouldUploadEvent"] != nil) {
        event.shouldUploadEvent = [json[@"shouldUploadEvent"] boolValue];
    }
    
    NSDictionary *jsonFlags = json[@"customFlags"];
    for (NSString *key in jsonFlags) {
        NSString *value = jsonFlags[key];
        [event addCustomFlag:value withKey:key];
    }
    
    return event;
}

+ (MPIdentityApiRequest *)MPIdentityApiRequest:(NSMutableDictionary *)json {
    MPIdentityApiRequest *request = [[MPIdentityApiRequest alloc] init];
    for (NSString *key in json) {
        NSString *value = json[key];
        [request setIdentity:value identityType:[CDVMParticle ConvertIdentityType:key]];
    }
    
    return request;
}

+ (MPIdentity)ConvertIdentityType:(NSString *)val {
    if ([val  isEqual: @"customerId"]) {
        return MPIdentityCustomerId;
    } else if ([val  isEqual: @"facebook"]) {
        return MPIdentityFacebook;
    } else if ([val  isEqual: @"twitter"]) {
        return MPIdentityTwitter;
    } else if ([val  isEqual: @"google"]) {
        return MPIdentityGoogle;
    } else if ([val  isEqual: @"microsoft"]) {
        return MPIdentityMicrosoft;
    } else if ([val  isEqual: @"yahoo"]) {
        return MPIdentityYahoo;
    } else if ([val  isEqual: @"email"]) {
        return MPIdentityEmail;
    } else if ([val  isEqual: @"alias"]) {
        return MPIdentityAlias;
    } else if ([val  isEqual: @"facebookCustom"]) {
        return MPIdentityFacebookCustomAudienceId;
    } else if ([val  isEqual: @"other2"]) {
        return MPIdentityOther2;
    } else if ([val  isEqual: @"other3"]) {
        return MPIdentityOther3;
    } else if ([val  isEqual: @"other4"]) {
        return MPIdentityOther4;
    } else if ([val  isEqual: @"other5"]) {
        return MPIdentityOther5;
    } else if ([val  isEqual: @"other6"]) {
        return MPIdentityOther6;
    } else if ([val  isEqual: @"other7"]) {
        return MPIdentityOther7;
    } else if ([val  isEqual: @"other8"]) {
        return MPIdentityOther8;
    } else if ([val  isEqual: @"other9"]) {
        return MPIdentityOther9;
    } else if ([val  isEqual: @"other10"]) {
        return MPIdentityOther10;
    } else if ([val  isEqual: @"mobileNumber"]) {
        return MPIdentityMobileNumber;
    } else if ([val  isEqual: @"phoneNumber2"]) {
        return MPIdentityPhoneNumber2;
    } else if ([val  isEqual: @"phoneNumber3"]) {
        return MPIdentityPhoneNumber3;
    } else if ([val  isEqual: @"iosIDFA"]) {
        return MPIdentityIOSAdvertiserId;
    } else if ([val  isEqual: @"iosIDFV"]) {
        return MPIdentityIOSVendorId;
    } else if ([val  isEqual: @"pushToken"]) {
        return MPIdentityPushToken;
    } else if ([val  isEqual: @"deviceApplicationStamp"]) {
        return MPIdentityDeviceApplicationStamp;
    } else {
        return MPIdentityOther;
    }
}

+ (MPGDPRConsent *)MPGDPRConsent:(NSMutableDictionary *)json {
    NSString *dateString =  json[@"timestamp"];
    NSDateFormatter *dateFormatter = [[NSDateFormatter alloc] init];
    [dateFormatter setDateFormat:@"yyyy-MM-dd HH:mm:ss"];
    NSDate *timestamp = [dateFormatter dateFromString:dateString];
    
    MPGDPRConsent *consentState = [[MPGDPRConsent alloc] init];
    consentState.consented = [json[@"consented"] boolValue];
    consentState.document = json[@"document"];
    consentState.timestamp = timestamp;
    consentState.location = json[@"location"];
    consentState.hardwareId = json[@"hardwareId"];
    
    return consentState;
}

+ (MPCCPAConsent *)MPCCPAConsent:(NSMutableDictionary *)json {
    NSString *dateString =  json[@"timestamp"];
    NSDateFormatter *dateFormatter = [[NSDateFormatter alloc] init];
    [dateFormatter setDateFormat:@"yyyy-MM-dd HH:mm:ss"];
    NSDate *timestamp = [dateFormatter dateFromString:dateString];
    
    MPCCPAConsent *consentState = [[MPCCPAConsent alloc] init];
    consentState.consented = [json[@"consented"] boolValue];
    consentState.document = json[@"document"];
    consentState.timestamp = timestamp;
    consentState.location = json[@"location"];
    consentState.hardwareId = json[@"hardwareId"];
    
    return consentState;
}

+ (NSString *)StringFromIdentityType:(MPIdentity)identityType {
    switch (identityType) {
        case MPIdentityCustomerId:
            return @"customerId";
        case MPIdentityFacebook:
            return @"facebook";
        case MPIdentityTwitter:
            return @"twitter";
        case MPIdentityGoogle:
            return @"google";
        case MPIdentityMicrosoft:
            return @"microsoft";
        case MPIdentityYahoo:
            return @"yahoo";
        case MPIdentityEmail:
            return @"email";
        case MPIdentityAlias:
            return @"alias";
        case MPIdentityFacebookCustomAudienceId:
            return @"facebookCustom";
        case MPIdentityOther2:
            return @"other2";
        case MPIdentityOther3:
            return @"other3";
        case MPIdentityOther4:
            return @"other4";
        case MPIdentityOther5:
            return @"other5";
        case MPIdentityOther6:
            return @"other6";
        case MPIdentityOther7:
            return @"other7";
        case MPIdentityOther8:
            return @"other8";
        case MPIdentityOther9:
            return @"other9";
        case MPIdentityOther10:
            return @"other10";
        case MPIdentityMobileNumber:
            return @"mobileNumber";
        case MPIdentityPhoneNumber2:
            return @"phoneNumber2";
        case MPIdentityPhoneNumber3:
            return @"phoneNumber3";
        case MPIdentityIOSAdvertiserId:
            return @"iosIDFA";
        case MPIdentityIOSVendorId:
            return @"iosIDFV";
        case MPIdentityPushToken:
            return @"pushToken";
        case MPIdentityDeviceApplicationStamp:
            return @"deviceApplicationStamp";
        default:
            return @"other";
    }
}

@end


