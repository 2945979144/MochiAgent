package com.mochi.agent

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.*
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewAssetLoader
import com.mochi.agent.core.AgentEventBus
import com.mochi.agent.core.AppRuntime
import com.mochi.agent.overlay.PetOverlayService
import org.json.JSONObject

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var runtime: AppRuntime
    private var unsubscribeBus: (() -> Unit)? = null

    private val notifLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ ->
        pushSnapshot()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.parseColor("#FFF6EE")

        runtime = AppRuntime.get(this)

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#FFF6EE"))
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mediaPlaybackRequiresUserGesture = false
                useWideViewPort = true
                loadWithOverviewMode = true
                textZoom = 100
            }
            addJavascriptInterface(MochiNativeBridge(this@MainActivity, runtime), "MochiNative")
            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                    return assetLoader.shouldInterceptRequest(request.url)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    pushSnapshot()
                }
            }
            webChromeClient = WebChromeClient()
        }
        setContentView(webView)

        unsubscribeBus = AgentEventBus.subscribe { _, rawJson ->
            dispatchToJs(rawJson)
        }

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else moveTaskToBack(true)
            }
        })
    }

    override fun onResume() {
        super.onResume()
        pushSnapshot()
    }

    override fun onDestroy() {
        unsubscribeBus?.invoke()
        unsubscribeBus = null
        super.onDestroy()
    }

    private fun pushSnapshot() {
        if (!::webView.isInitialized) return
        val snap = runtime.buildSnapshot()
        AgentEventBus.emit("snapshot", mapOf("data" to snap))
    }

    private fun dispatchToJs(rawJson: String) {
        val quoted = JSONObject.quote(rawJson)
        runOnUiThread {
            if (!isDestroyed && ::webView.isInitialized) {
                webView.evaluateJavascript("window.__mochiRawEvent && window.__mochiRawEvent($quoted);", null)
            }
        }
    }

    fun setOverlayRunning(enable: Boolean) {
        val intent = Intent(this, PetOverlayService::class.java).apply {
            action = if (enable) PetOverlayService.ACTION_START else PetOverlayService.ACTION_STOP
        }
        if (enable) {
            if (!Settings.canDrawOverlays(this)) {
                openOverlayPermissionSettings()
                return
            }
            ContextCompat.startForegroundService(this, intent)
        } else {
            stopService(intent)
            runtime.updateOverlayState(false, "hidden")
        }
    }

    fun openOverlayPermissionSettings() {
        val intent = Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:$packageName")
        ).apply { addFlags(Intent.FLAG_ACTIVITY_NEW_TASK) }
        runCatching { startActivity(intent) }
        AgentEventBus.toast("请开启「显示在其他应用上层」权限后返回", "info")
    }

    fun openUsageStatsSettings() {
        val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { startActivity(intent) }
        AgentEventBus.toast("可选权限：允许 Mochi 感知当前前台应用以优化主动关心", "info")
    }

    fun requestNotifPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notifLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }
}
