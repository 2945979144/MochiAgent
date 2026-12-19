package com.mochi.agent.gateway.asr

import com.mochi.agent.model.SettingsDto

data class AsrTranscriptionResult(
    val text: String,
    val emotion: String = "neutral",
    val audioEvent: String? = null,
    val provider: String = "sense-voice",
    val latencyMs: Int = 0
)

/**
 * Category 3 Gateway Contract: Automatic Speech & Vocal Emotion Recognition (ASR).
 */
interface AsrProvider {
    val id: String
    fun isAvailable(): Boolean
    fun startListening(
        settings: SettingsDto,
        onReady: () -> Unit,
        onPartial: (String) -> Unit,
        onFinal: (AsrTranscriptionResult) -> Unit,
        onError: (String) -> Unit
    )

    fun stopListening()
    fun destroy()
}
