package com.mochi.agent.gateway

import android.content.Context
import com.mochi.agent.gateway.asr.AndroidSystemAsrProvider
import com.mochi.agent.gateway.asr.AsrTranscriptionResult
import com.mochi.agent.gateway.asr.GatewayNeuralAsrProvider
import com.mochi.agent.gateway.embedding.EmbeddingProvider
import com.mochi.agent.gateway.embedding.HybridCjkEmbeddingProvider
import com.mochi.agent.gateway.llm.ChatLlmProvider
import com.mochi.agent.gateway.llm.DeepSeekChatProvider
import com.mochi.agent.gateway.llm.ScriptedDemoChatProvider
import com.mochi.agent.gateway.tts.AndroidSystemTtsProvider
import com.mochi.agent.gateway.tts.GatewayNeuralTtsProvider
import com.mochi.agent.gateway.tts.TtsSpeakRequest
import com.mochi.agent.gateway.vision.VisionGatewayProvider
import com.mochi.agent.gateway.vision.VisionProvider
import com.mochi.agent.model.SettingsDto

/**
 * Single Unified Model Gateway Layer for MochiAgent Android Runtime.
 * Routes all 5 model categories (LLM, TTS, ASR, Vision, Embedding) with automatic fallback:
 *  1. Chat & Reasoning LLM -> DeepSeekChatProvider | ScriptedDemoChatProvider
 *  2. Text-to-Speech (TTS) -> GatewayNeuralTtsProvider (Kokoro / Melo / VITS / Edge) -> AndroidSystemTtsProvider
 *  3. Speech & Emotion ASR -> GatewayNeuralAsrProvider (SenseVoice / Paraformer) -> AndroidSystemAsrProvider
 *  4. Multimodal Vision    -> VisionGatewayProvider
 *  5. Semantic Embedding   -> HybridCjkEmbeddingProvider
 */
class ModelGateway(context: Context) {
    val deepSeekLlm = DeepSeekChatProvider()
    val demoLlm = ScriptedDemoChatProvider()

    private val neuralTts = GatewayNeuralTtsProvider(context)
    private val systemTts = AndroidSystemTtsProvider(context)

    private val neuralAsr = GatewayNeuralAsrProvider()
    private val systemAsr = AndroidSystemAsrProvider(context)

    val vision: VisionProvider = VisionGatewayProvider()
    val embedding: EmbeddingProvider = HybridCjkEmbeddingProvider()

    fun selectChatLlm(settings: SettingsDto): ChatLlmProvider {
        return when (settings.mode) {
            "demo" -> demoLlm
            "live" -> if (settings.apiKey.isNotBlank()) deepSeekLlm else demoLlm
            else -> if (settings.apiKey.isNotBlank()) deepSeekLlm else demoLlm
        }
    }

    fun speak(
        text: String,
        speed: Float,
        settings: SettingsDto,
        onStart: () -> Unit,
        onDone: () -> Unit,
        onError: (String) -> Unit
    ): Boolean {
        if (settings.ttsProvider != "android-system" && settings.gatewayUrl.isNotBlank()) {
            val req = TtsSpeakRequest(
                text = text,
                provider = settings.ttsProvider,
                voice = settings.ttsVoice,
                speed = speed
            )
            return neuralTts.speak(
                request = req,
                settings = settings,
                onStart = onStart,
                onDone = onDone,
                onError = {
                    // Seamless fallback to pitch-neutral system TTS if local gateway isn't running
                    systemTts.speak(req, settings, onStart, onDone, onError)
                }
            )
        }
        return systemTts.speak(
            TtsSpeakRequest(text, "android-system", "zh-CN", speed),
            settings,
            onStart,
            onDone,
            onError
        )
    }

    fun stopSpeaking() {
        neuralTts.stop()
        systemTts.stop()
    }

    fun isAsrAvailable(): Boolean = true

    fun startListening(
        settings: SettingsDto,
        onReady: () -> Unit,
        onPartial: (String) -> Unit,
        onFinal: (AsrTranscriptionResult) -> Unit,
        onError: (String) -> Unit
    ) {
        if (settings.asrProvider != "android-system" && settings.gatewayUrl.isNotBlank()) {
            neuralAsr.startListening(
                settings = settings,
                onReady = onReady,
                onPartial = onPartial,
                onFinal = onFinal,
                onError = { errCode ->
                    if (errCode == "gateway_unreachable" || errCode.startsWith("gateway_")) {
                        systemAsr.startListening(settings, onReady, onPartial, onFinal, onError)
                    } else {
                        onError(errCode)
                    }
                }
            )
            return
        }
        systemAsr.startListening(settings, onReady, onPartial, onFinal, onError)
    }

    fun stopListening() {
        neuralAsr.stopListening()
        systemAsr.stopListening()
    }

    fun shutdown() {
        neuralTts.shutdown()
        systemTts.shutdown()
        neuralAsr.destroy()
        systemAsr.destroy()
    }
}
