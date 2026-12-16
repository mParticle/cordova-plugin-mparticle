// swift-tools-version:5.9
// cordova-ios 8 installs this plugin as a Swift package. The package and product name must equal
// the plugin id.

import PackageDescription

let package = Package(
    name: "@mparticle/cordova-rokt-payment-extension",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "@mparticle/cordova-rokt-payment-extension", targets: ["MParticleCordovaRoktPaymentExtension"]),
    ],
    dependencies: [
        // Released in lockstep with the Rokt iOS SDK (rokt-sdk-ios), at the same version, after 2.0.3; the public
        // API is unchanged from 2.x. RoktSDKPlus requires the same range.
        .package(url: "https://github.com/ROKT/rokt-payment-extension-ios.git", "5.7.0"..<"6.0.0"),
    ],
    targets: [
        .target(
            name: "MParticleCordovaRoktPaymentExtension",
            dependencies: [.product(name: "RoktPaymentExtension", package: "rokt-payment-extension-ios")],
            path: "src/ios"
        ),
    ]
)
