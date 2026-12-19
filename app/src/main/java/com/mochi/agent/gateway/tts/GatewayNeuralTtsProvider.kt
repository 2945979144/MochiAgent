package com.mochi.agent.gateway.tts

import android.content.Context
import android.media.MediaPlayer
import com.mochi.agent.model.SettingsDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Category 2A: Neural TTS via Mochi Model Gateway (`/v1/tts/synthesize`).
 * Supports Kokoro-82M v1.1 (Apache-2.0), MeloTTS (MIT), VITS Anime, and Edge Neural voices.
 */
class GatewayNeuralTtsProvider(context: Context) : TtsProvider {
    override val id: String = "gateway-neural"

    private val cacheDir = File(context.applicationContext.cacheDir, "tts_audio").apply { mkdirs() }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val client = OkHttpClient.Builder()
        .connectTimeout(3, TimeUnit.SECONDS)
        .readTimeout(18, TimeUnit.SECONDS)
        .build()
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    @Volatile
    private var currentPlayer: MediaPlayer? = null
    private var currentJob: Job? = null

    override fun speak(
        request: TtsSpeakRequest,
        settings: SettingsDto,
        onStart: () -> Unit,
        onDone: () -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        val base = settings.gatewayUrl.trim().trimEnd('/')
        if (base.isBlank() || request.provider == "android-system") return false
        stop()

        currentJob = scope.launch {
            try {
                val payload = JSONObject()
                    .put("text", request.text)
                    .put("provider", request.provider.ifBlank { settings.ttsProvider })
                    .put("voice", request.voice.ifBlank { settings.ttsVoice })
                    .put("speed", request.speed.toDouble().coerceIn(0.75, 1.35))

                val req = Request.Builder()
                    .url("$base/v1/tts/synthesize")
                    .post(payload.toString().toRequestBody(jsonMedia))
                    .build()

                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        onError("Gateway TTS HTTP ${resp.code}")
                        return@use
                    }
                    val mime = resp.header("Content-Type") ?: "audio/wav"
                    val ext = if (mime.contains("mpeg") || mime.contains("mp3")) "mp3" else "wav"
                    val bytes = resp.body?.bytes() ?: ByteArray(0)
                    if (bytes.isEmpty()) {
                        onError("Empty TTS audio payload")
                        return@use
                    }
                    val outFile = File(cacheDir, "utterance_${System.currentTimeMillis()}.$ext")
                    outFile.writeBytes(bytes)

                    val mp = MediaPlayer()
                    currentPlayer = mp
                    mp.setDataSource(outFile.absolutePath)
                    mp.setOnPreparedListener {
                        onStart()
                        it.start()
                    }
                    mp.setOnCompletionListener {
                        runCatching { it.release() }
                        runCatching { outFile.delete() }
                        if (currentPlayer === it) currentPlayer = null
                        onDone()
                    }
                    mp.setOnErrorListener { player, what, _ ->
                        runCatching { player.release() }
                        runCatching { outFile.delete() }
                        if (currentPlayer === player) currentPlayer = null
                        onError("MediaPlayer error $what")
                        true
                    }
                    mp.prepareAsync()
                }
            } catch (e: Exception) {
                onError(e.message ?: "Gateway TTS unreachable")
            }
        }
        return true
    }

    override fun stop() {
        currentJob?.cancel()
        currentJob = null
        val p = currentPlayer
        currentPlayer = null
        if (p != null) {
            runCatching { if (p.isPlaying) p.stop() }
            runCatching { p.release() }
        }
    }

    override fun shutdown() {
        stop()
    }
}
