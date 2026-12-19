package com.mochi.agent.gateway.llm

import com.mochi.agent.model.PersonaDto
import com.mochi.agent.model.SettingsDto
import org.json.JSONArray

data class LlmToolCall(
    val id: String,
    val name: String,
    val argumentsJson: String
)

data class LlmResponse(
    val content: String?,
    val reasoningContent: String? = null,
    val toolCalls: List<LlmToolCall> = emptyList(),
    val promptTokens: Int = 0,
    val completionTokens: Int = 0,
    val finishReason: String = "stop",
    val providerName: String,
    val modelName: String
)

data class LlmRequest(
    val messages: JSONArray,
    val tools: JSONArray?,
    val temperature: Double = 0.78,
    val maxTokens: Int = 420,
    val turnHint: LlmTurnHint? = null,
    val onTokenDelta: ((delta: String, full: String) -> Unit)? = null
)

data class LlmTurnHint(
    val userText: String,
    val source: String,
    val round: Int,
    val persona: PersonaDto,
    val previousToolResults: List<Pair<String, String>> = emptyList()
)

/**
 * Category 1 Gateway Contract: Chat & Reasoning Large Language Model.
 */
interface ChatLlmProvider {
    val name: String
    suspend fun complete(request: LlmRequest, settings: SettingsDto): LlmResponse
}
