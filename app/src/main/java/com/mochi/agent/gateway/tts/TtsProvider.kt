package com.mochi.agent.gateway.tts

import com.mochi.agent.model.SettingsDto

data class TtsSpeakRequest(
    val text: String,
    val provider: String,
    val voice: String,
    val speed: Float = 1.0f
)

/**
 * Category 2 Gateway Contract: Text-to-Speech (TTS) Voice Synthesis.
 */
interface TtsProvider {
    val id: String
    fun speak(
        request: TtsSpeakRequest,
        settings: SettingsDto,
        onStart: () -> Unit,
        onDone: () -> Unit,
        onError: (String) -> Unit
    ): Boolean

    fun stop()
    fun shutdown()
}
