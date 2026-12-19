package com.mochi.agent.gateway.asr

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import com.mochi.agent.model.SettingsDto
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.TimeUnit
import kotlin.math.sqrt

/**
 * Category 3A: Neural ASR via Mochi Model Gateway (`/v1/asr/transcribe` -> SenseVoiceSmall / Paraformer-zh).
 * Captures raw 16kHz PCM directly from `AudioRecord` (no disruptive Android system "beep"!),
 * performs lightweight silence auto-stop (VAD), and returns transcribed text + vocal emotion.
 */
class GatewayNeuralAsrProvider : AsrProvider {
    override val id: String = "gateway-neural-asr"

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val client = OkHttpClient.Builder()
        .connectTimeout(3, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var recording = false
    private var recordJob: Job? = null

    override fun isAvailable(): Boolean = true

    @SuppressLint("MissingPermission")
    override fun startListening(
        settings: SettingsDto,
        onReady: () -> Unit,
        onPartial: (String) -> Unit,
        onFinal: (AsrTranscriptionResult) -> Unit,
        onError: (String) -> Unit
    ) {
        val base = settings.gatewayUrl.trim().trimEnd('/')
        if (base.isBlank() || settings.asrProvider == "android-system") {
            onError("gateway_disabled")
            return
        }
        stopListening()
        recording = true

        recordJob = scope.launch {
            val sampleRate = 16000
            val minBuf = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            ).coerceAtLeast(3200)

            val recorder = runCatching {
                AudioRecord(
                    MediaRecorder.AudioSource.MIC,
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    minBuf * 2
                )
            }.getOrNull()

            if (recorder == null || recorder.state != AudioRecord.STATE_INITIALIZED) {
                recording = false
                runCatching { recorder?.release() }
                onError("mic_init_failed")
                return@launch
            }

            val pcmOut = ByteArrayOutputStream()
            val shortBuf = ShortArray(1600) // 100ms frames at 16kHz
            var heardSpeech = false
            var silenceFramesAfterSpeech = 0
            var totalFrames = 0

            try {
                recorder.startRecording()
                onReady()
                while (recording && totalFrames < 150) { // max 15s per utterance
                    val read = recorder.read(shortBuf, 0, shortBuf.size)
                    if (read <= 0) continue
                    totalFrames++

                    var sumSq = 0.0
                    val byteChunk = ByteBuffer.allocate(read * 2).order(ByteOrder.LITTLE_ENDIAN)
                    for (i in 0 until read) {
                        val s = shortBuf[i]
                        byteChunk.putShort(s)
                        sumSq += s.toDouble() * s.toDouble()
                    }
                    pcmOut.write(byteChunk.array())
                    val rms = sqrt(sumSq / read)
                    if (rms > 420.0) {
                        heardSpeech = true
                        silenceFramesAfterSpeech = 0
                    } else if (heardSpeech) {
                        silenceFramesAfterSpeech++
                        if (silenceFramesAfterSpeech >= 11) break // ~1.1s trailing silence -> auto-finish
                    }
                }
            } finally {
                recording = false
                runCatching { recorder.stop() }
                runCatching { recorder.release() }
            }

            val pcmBytes = pcmOut.toByteArray()
            if (!heardSpeech || pcmBytes.size < 3200) {
                onError("no-speech")
                return@launch
            }

            try {
                val wavBytes = wrapPcm16MonoWav(pcmBytes, sampleRate)
                val multipart = MultipartBody.Builder()
                    .setType(MultipartBody.FORM)
                    .addFormDataPart("provider", settings.asrProvider.ifBlank { "sense-voice" })
                    .addFormDataPart(
                        "file",
                        "speech.wav",
                        wavBytes.toRequestBody("audio/wav".toMediaType())
                    )
                    .build()

                val req = Request.Builder()
                    .url("$base/v1/asr/transcribe")
                    .post(multipart)
                    .build()

                client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        onError("gateway_http_${resp.code}")
                        return@use
                    }
                    val obj = JSONObject(resp.body?.string() ?: "{}")
                    if (!obj.optBoolean("ok", false)) {
                        onError(obj.optString("error", "asr_failed"))
                        return@use
                    }
                    val text = obj.optString("text", "").trim()
                    if (text.isEmpty()) {
                        onError("no-speech")
                    } else {
                        onFinal(
                            AsrTranscriptionResult(
                                text = text,
                                emotion = obj.optString("emotion", "neutral"),
                                audioEvent = obj.optString("audioEvent", "").ifBlank { null },
                                provider = obj.optString("provider", settings.asrProvider),
                                latencyMs = obj.optInt("latencyMs", 0)
                            )
                        )
                    }
                }
            } catch (_: Exception) {
                onError("gateway_unreachable")
            }
        }
    }

    override fun stopListening() {
        recording = false
    }

    override fun destroy() {
        recording = false
        recordJob?.cancel()
        recordJob = null
    }

    private fun wrapPcm16MonoWav(pcm: ByteArray, sampleRate: Int): ByteArray {
        val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray(Charsets.US_ASCII))
        header.putInt(36 + pcm.size)
        header.put("WAVE".toByteArray(Charsets.US_ASCII))
        header.put("fmt ".toByteArray(Charsets.US_ASCII))
        header.putInt(16)
        header.putShort(1) // PCM
        header.putShort(1) // Mono
        header.putInt(sampleRate)
        header.putInt(sampleRate * 2)
        header.putShort(2)
        header.putShort(16)
        header.put("data".toByteArray(Charsets.US_ASCII))
        header.putInt(pcm.size)
        return header.array() + pcm
    }
}
