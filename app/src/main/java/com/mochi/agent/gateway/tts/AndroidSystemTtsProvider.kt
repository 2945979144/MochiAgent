package com.mochi.agent.gateway.tts

import android.content.Context
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.mochi.agent.model.SettingsDto
import java.util.Locale
import java.util.UUID

/**
 * Category 2B: Offline Android System TextToSpeech fallback.
 * NOTE: Keeps natural formant pitch (`1.0f`) to avoid metallic chipmunk distortion on SAPI/AOSP voices.
 */
class AndroidSystemTtsProvider(context: Context) : TtsProvider {
    override val id: String = "android-system"

    private var tts: TextToSpeech? = null
    @Volatile
    private var ready: Boolean = false
    private var pending: (() -> Unit)? = null

    @Volatile
    private var activeOnStart: (() -> Unit)? = null
    @Volatile
    private var activeOnDone: (() -> Unit)? = null
    @Volatile
    private var activeOnError: ((String) -> Unit)? = null

    init {
        runCatching {
            tts = TextToSpeech(context.applicationContext) { status ->
                if (status == TextToSpeech.SUCCESS) {
                    val res = tts?.setLanguage(Locale.SIMPLIFIED_CHINESE)
                    ready = res != TextToSpeech.LANG_MISSING_DATA && res != TextToSpeech.LANG_NOT_SUPPORTED
                    tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                        override fun onStart(utteranceId: String?) {
                            activeOnStart?.invoke()
                        }

                        override fun onDone(utteranceId: String?) {
                            activeOnDone?.invoke()
                        }

                        @Deprecated("Deprecated in Java")
                        override fun onError(utteranceId: String?) {
                            activeOnError?.invoke("system_tts_error")
                        }
                    })
                    val task = pending
                    pending = null
                    if (ready && task != null) task.invoke()
                }
            }
        }
    }

    override fun speak(
        request: TtsSpeakRequest,
        settings: SettingsDto,
        onStart: () -> Unit,
        onDone: () -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        val clean = request.text.trim()
        if (clean.isEmpty()) return false
        activeOnStart = onStart
        activeOnDone = onDone
        activeOnError = onError

        val runSpeak = {
            runCatching {
                // Force neutral pitch 1.0f so fallback system voice doesn't sound like robotic chipmunk
                tts?.setPitch(1.0f)
                tts?.setSpeechRate(request.speed.coerceIn(0.85f, 1.15f))
                val uid = "mochi_sys_${UUID.randomUUID().toString().take(8)}"
                tts?.speak(clean, TextToSpeech.QUEUE_FLUSH, null, uid)
            }
        }

        if (!ready) {
            pending = { runSpeak() }
            return true
        }
        return runSpeak().isSuccess
    }

    override fun stop() {
        pending = null
        runCatching { tts?.stop() }
    }

    override fun shutdown() {
        stop()
        runCatching { tts?.shutdown() }
        tts = null
    }
}
