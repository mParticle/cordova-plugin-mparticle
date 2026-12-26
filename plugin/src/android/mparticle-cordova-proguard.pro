# MParticleCordovaPlugin is instantiated reflectively by Cordova from res/xml/config.xml.
-keep class com.mparticle.cordova.MParticleCordovaPlugin {
    public <init>();
}
