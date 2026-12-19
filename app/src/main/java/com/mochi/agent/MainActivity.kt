package com.mochi.agent

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.view.HapticFeedbackConstants
import android.view.View
import android.webkit.*
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.webkit.WebViewAssetLoader
import com.mochi.agent.core.AgentEventBus
import com.mochi.agent.core.AppRuntime
import com.mochi.agent.overlay.PetOverlayService
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.UUID

class MainActivity : AppCompatActivity() {
    private lateinit var webView: WebView
    private lateinit var runtime: AppRuntime
    private var unsubscribeBus: (() -> Unit)? = null

    // WebView file chooser & camera capture state
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingCameraUri: Uri? = null

    // WebView WebRTC permission request state
    private var pendingWebPermissionRequest: PermissionRequest? = null

    // Native SpeechRecognizer & TextToSpeech state
    private var speechRecognizer: SpeechRecognizer? = null
    private var pendingStartSpeechAfterPerm = false
    private var tts: TextToSpeech? = null
    private var ttsReady = false
    private var pendingTtsQueue: Triple<String, Float, Float>? = null

    private val notifLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { _ ->
        pushSnapshot()
    }

    private val audioPermLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (pendingStartSpeechAfterPerm) {
            pendingStartSpeechAfterPerm = false
            if (granted) {
                startNativeSpeechInternal()
            } else {
                AgentEventBus.emit("native_speech", mapOf("state" to "error", "error" to "permission_denied"))
            }
        }
    }

    private val webRtcPermLauncher = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
        val req = pendingWebPermissionRequest
        pendingWebPermissionRequest = null
        if (req != null) {
            val allGranted = results.values.all { it }
            if (allGranted) {
                runCatching { req.grant(req.resources) }
            } else {
                runCatching { req.deny() }
            }
        }
    }

    private val fileChooserLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val cb = pendingFileCallback
        val camUri = pendingCameraUri
        pendingFileCallback = null
        pendingCameraUri = null
        if (cb == null) return@registerForActivityResult

        if (result.resultCode != Activity.RESULT_OK) {
            cb.onReceiveValue(null)
            return@registerForActivityResult
        }

        val data = result.data
        val uris = mutableListOf<Uri>()
        if (data != null) {
            val single = data.data
            val clip = data.clipData
            if (single != null) {
                uris.add(single)
            } else if (clip != null) {
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i)?.uri?.let { uris.add(it) }
                }
            }
        }
        if (uris.isEmpty() && camUri != null) {
            uris.add(camUri)
        }
        cb.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.parseColor("#FFF8F0")

        runtime = AppRuntime.get(this)
        initNativeTts()

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#FFF8F0"))
            overScrollMode = View.OVER_SCROLL_NEVER
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = true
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
            webChromeClient = object : WebChromeClient() {
                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    pendingFileCallback?.onReceiveValue(null)
                    pendingFileCallback = filePathCallback
                    pendingCameraUri = null

                    val acceptTypes = fileChooserParams?.acceptTypes?.joinToString(",") ?: "image/*"
                    val wantsImage = acceptTypes.isBlank() || acceptTypes.contains("image") || acceptTypes.contains("*/*")

                    val pickIntent = Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = if (wantsImage) "image/*" else "*/*"
                    }

                    val initialIntents = mutableListOf<Intent>()
                    if (wantsImage) {
                        val hasCamPerm = ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.CAMERA
                        ) == PackageManager.PERMISSION_GRANTED
                        if (hasCamPerm || packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)) {
                            runCatching {
                                val dir = File(cacheDir, "captures").apply { mkdirs() }
                                val photoFile = File(dir, "mochi_${System.currentTimeMillis()}.jpg")
                                val uri = FileProvider.getUriForFile(
                                    this@MainActivity,
                                    "$packageName.fileprovider",
                                    photoFile
                                )
                                pendingCameraUri = uri
                                val camIntent = Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
                                    putExtra(MediaStore.EXTRA_OUTPUT, uri)
                                    addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
                                }
                                initialIntents.add(camIntent)
                            }
                        }
                    }

                    val chooser = Intent.createChooser(pickIntent, "选择照片或拍一张").apply {
                        if (initialIntents.isNotEmpty()) {
                            putExtra(Intent.EXTRA_INITIAL_INTENTS, initialIntents.toTypedArray())
                        }
                    }

                    return try {
                        fileChooserLauncher.launch(chooser)
                        true
                    } catch (_: Exception) {
                        pendingFileCallback = null
                        pendingCameraUri = null
                        false
                    }
                }

                override fun onPermissionRequest(request: PermissionRequest?) {
                    if (request == null) return
                    val neededAndroidPerms = mutableListOf<String>()
                    for (res in request.resources) {
                        if (res == PermissionRequest.RESOURCE_AUDIO_CAPTURE) {
                            if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                                neededAndroidPerms.add(Manifest.permission.RECORD_AUDIO)
                            }
                        }
                        if (res == PermissionRequest.RESOURCE_VIDEO_CAPTURE) {
                            if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                                neededAndroidPerms.add(Manifest.permission.CAMERA)
                            }
                        }
                    }
                    if (neededAndroidPerms.isEmpty()) {
                        runOnUiThread { runCatching { request.grant(request.resources) } }
                    } else {
                        pendingWebPermissionRequest?.deny()
                        pendingWebPermissionRequest = request
                        webRtcPermLauncher.launch(neededAndroidPerms.distinct().toTypedArray())
                    }
                }
            }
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
        runCatching {
            speechRecognizer?.destroy()
            speechRecognizer = null
        }
        runCatching {
            tts?.stop()
            tts?.shutdown()
            tts = null
        }
        super.onDestroy()
    }

    private fun initNativeTts() {
        runCatching {
            tts = TextToSpeech(this) { status ->
                if (status == TextToSpeech.SUCCESS) {
                    val res = tts?.setLanguage(Locale.SIMPLIFIED_CHINESE)
                    ttsReady = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED
                    tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {
                            AgentEventBus.emit("native_tts", mapOf("state" to "start"))
                        }

                        override fun onDone(utteranceId: String?) {
                            AgentEventBus.emit("native_tts", mapOf("state" to "done"))
                        }

                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            AgentEventBus.emit("native_tts", mapOf("state" to "error"))
                        }
                    })
                    val queued = pendingTtsQueue
                    pendingTtsQueue = null
                    if (ttsReady && queued != null) {
                        speakNativeTts(queued.first, queued.second, queued.third)
                    }
                }
            }
        }
    }

    fun isNativeVoiceRecognitionAvailable(): Boolean {
        return runCatching { SpeechRecognizer.isRecognitionAvailable(this) }.getOrDefault(false)
    }

    fun startNativeVoiceListening() {
        runOnUiThread {
            val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                pendingStartSpeechAfterPerm = true
                audioPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
                return@runOnUiThread
            }
            startNativeSpeechInternal()
        }
    }

    private fun startNativeSpeechInternal() {
        if (!isNativeVoiceRecognitionAvailable()) {
            AgentEventBus.emit("native_speech", mapOf("state" to "error", "error" to "not_available"))
            return
        }
        runCatching {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        }
        val recognizer = runCatching { SpeechRecognizer.createSpeechRecognizer(this) }.getOrNull()
        if (recognizer == null) {
            AgentEventBus.emit("native_speech", mapOf("state" to "error", "error" to "init_failed"))
            return
        }
        speechRecognizer = recognizer
        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                AgentEventBus.emit("native_speech", mapOf("state" to "listening"))
            }

            override fun onBeginningOfSpeech() {}
            override fun onRmsChanged(rmsdB: Float) {}
            override fun onBufferReceived(buffer: ByteArray?) {}
            override fun onEndOfSpeech() {}

            override fun onPartialResults(partialResults: Bundle?) {
                val list = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val text = list?.firstOrNull()?.trim().orEmpty()
                if (text.isNotEmpty()) {
                    AgentEventBus.emit("native_speech", mapOf("state" to "partial", "text" to text))
                }
            }

            override fun onResults(results: Bundle?) {
                val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val text = list?.firstOrNull()?.trim().orEmpty()
                AgentEventBus.emit("native_speech", mapOf("state" to "final", "text" to text))
            }

            override fun onError(error: Int) {
                val code = when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> "no-speech"
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "permission_denied"
                    else -> "error_$error"
                }
                AgentEventBus.emit("native_speech", mapOf("state" to "error", "error" to code))
            }

            override fun onEvent(eventType: Int, params: Bundle?) {}
        })

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
        }
        runCatching {
            recognizer.startListening(intent)
        }.onFailure {
            AgentEventBus.emit("native_speech", mapOf("state" to "error", "error" to "start_failed"))
        }
    }

    fun stopNativeVoiceListening() {
        runOnUiThread {
            runCatching { speechRecognizer?.stopListening() }
        }
    }

    fun speakNativeTts(text: String, pitch: Float, rate: Float): Boolean {
        val clean = text.trim()
        if (clean.isEmpty()) return false
        if (!ttsReady) {
            pendingTtsQueue = Triple(clean, pitch, rate)
            return true
        }
        return runCatching {
            tts?.setPitch(pitch.coerceIn(0.6f, 1.8f))
            tts?.setSpeechRate(rate.coerceIn(0.6f, 1.6f))
            val uid = "mochi_tts_${UUID.randomUUID().toString().take(8)}"
            val code = tts?.speak(clean, TextToSpeech.QUEUE_FLUSH, null, uid)
            code == TextToSpeech.SUCCESS
        }.getOrDefault(false)
    }

    fun stopNativeTts() {
        pendingTtsQueue = null
        runCatching { tts?.stop() }
    }

    fun performGentleHaptic(kind: String) {
        runOnUiThread {
            if (::webView.isInitialized) {
                val constant = when (kind) {
                    "heavy", "unlock" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.LONG_PRESS
                    else -> HapticFeedbackConstants.CLOCK_TICK
                }
                webView.performHapticFeedback(constant)
            }
            runCatching {
                val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    (getSystemService(VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    getSystemService(VIBRATOR_SERVICE) as? Vibrator
                }
                if (vibrator?.hasVibrator() == true && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    val ms = if (kind == "unlock") 24L else 12L
                    val amp = if (kind == "unlock") 110 else 65
                    vibrator.vibrate(VibrationEffect.createOneShot(ms, amp))
                }
            }
        }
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
        AgentEventBus.toast("可选权限：允许麻薯感知前台应用以减少打扰", "info")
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
