# Keep Gson models & JavascriptInterface
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keep class com.mochi.agent.model.** { *; }
