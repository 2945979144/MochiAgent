package com.mochi.agent.gateway.llm

import com.mochi.agent.core.MemoryMath
import com.mochi.agent.model.SettingsDto
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * Category 1A: OpenAI/DeepSeek-compatible HTTP + SSE streaming Chat & Reasoning LLM provider.
 * Supports exponential backoff on 429/5xx, strict tool-calling, and `reasoning_content` for `deepseek-reasoner`.
 * Can connect directly to DeepSeek Cloud OR via the Mochi Model Gateway (`/v1/llm/chat`).
 */
class DeepSeekChatProvider : ChatLlmProvider {
    override val name: String = "deepseek"

    private val client = OkHttpClient.Builder()
        .connectTimeout(18, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .writeTimeout(18, TimeUnit.SECONDS)
        .build()

    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    override suspend fun complete(request: LlmRequest, settings: SettingsDto): LlmResponse {
        val base = settings.baseUrl.trim().trimEnd('/')
        val endpoint = if (base.endsWith("/chat/completions")) base else "$base/chat/completions"
        val model = settings.model.trim().ifBlank { "deepseek-chat" }

        val useStream = request.onTokenDelta != null
        val bodyObj = JSONObject()
            .put("model", model)
            .put("messages", request.messages)
            .put("max_tokens", request.maxTokens)
            .put("stream", useStream)

        val isReasoner = model.contains("reasoner", ignoreCase = true)
        if (!isReasoner) {
            bodyObj.put("temperature", request.temperature)
        }
        if (request.tools != null && request.tools.length() > 0 && !isReasoner) {
            bodyObj.put("tools", request.tools)
            bodyObj.put("tool_choice", "auto")
        }

        val httpReq = Request.Builder()
            .url(endpoint)
            .addHeader("Authorization", "Bearer ${settings.apiKey.trim()}")
            .addHeader("Content-Type", "application/json")
            .post(bodyObj.toString().toRequestBody(jsonMedia))
            .build()

        var lastErr: Exception? = null
        val delays = longArrayOf(0L, 650L, 1600L)
        for (attempt in delays.indices) {
            if (delays[attempt] > 0) kotlinx.coroutines.delay(delays[attempt])
            try {
                client.newCall(httpReq).execute().use { resp ->
                    if (resp.code == 429 || resp.code in 500..599) {
                        val errBody = resp.body?.string() ?: ""
                        lastErr = IOException("HTTP ${resp.code}: ${errBody.take(220)}")
                        return@use
                    }
                    if (!resp.isSuccessful) {
                        val raw = resp.body?.string() ?: ""
                        throw IOException("DeepSeek API HTTP ${resp.code}: ${raw.take(260)}")
                    }
                    return if (useStream) {
                        parseSseStream(resp, model, request.onTokenDelta)
                    } else {
                        val raw = resp.body?.string() ?: ""
                        parseResponse(raw, model)
                    }
                }
            } catch (e: IOException) {
                lastErr = e
                if (attempt == delays.lastIndex || e.message?.contains("HTTP 40") == true) throw e
            }
        }
        throw lastErr ?: IOException("DeepSeek request failed")
    }

    private fun parseSseStream(
        resp: okhttp3.Response,
        fallbackModel: String,
        onDelta: ((String, String) -> Unit)?
    ): LlmResponse {
        val body = resp.body ?: throw IOException("Empty SSE stream body")
        val contentBuf = StringBuilder()
        val reasoningBuf = StringBuilder()
        var finishReason = "stop"
        var resolvedModel = fallbackModel
        var promptTok = 0
        var compTok = 0

        class PartialTool(var id: String = "", var name: String = "", val args: StringBuilder = StringBuilder())
        val toolMap = LinkedHashMap<Int, PartialTool>()

        body.charStream().buffered().useLines { lines ->
            for (rawLine in lines) {
                val line = rawLine.trim()
                if (!line.startsWith("data:")) continue
                val payload = line.removePrefix("data:").trim()
                if (payload.isEmpty() || payload == "[DONE]") continue
                val chunk = runCatching { JSONObject(payload) }.getOrNull() ?: continue
                resolvedModel = chunk.optString("model", resolvedModel)
                chunk.optJSONObject("usage")?.let { u ->
                    promptTok = u.optInt("prompt_tokens", promptTok)
                    compTok = u.optInt("completion_tokens", compTok)
                }
                val choices = chunk.optJSONArray("choices") ?: continue
                if (choices.length() == 0) continue
                val c0 = choices.getJSONObject(0)
                if (!c0.isNull("finish_reason")) {
                    finishReason = c0.optString("finish_reason", finishReason)
                }
                val delta = c0.optJSONObject("delta") ?: continue
                if (!delta.isNull("reasoning_content")) {
                    val rc = delta.optString("reasoning_content", "")
                    if (rc.isNotEmpty()) reasoningBuf.append(rc)
                }
                if (!delta.isNull("content")) {
                    val dc = delta.optString("content", "")
                    if (dc.isNotEmpty()) {
                        contentBuf.append(dc)
                        onDelta?.invoke(dc, contentBuf.toString())
                    }
                }
                val tcArr = delta.optJSONArray("tool_calls")
                if (tcArr != null) {
                    for (i in 0 until tcArr.length()) {
                        val tc = tcArr.getJSONObject(i)
                        val idx = tc.optInt("index", i)
                        val slot = toolMap.getOrPut(idx) { PartialTool() }
                        val idVal = tc.optString("id", "")
                        if (idVal.isNotEmpty()) slot.id = idVal
                        tc.optJSONObject("function")?.let { fn ->
                            val nVal = fn.optString("name", "")
                            if (nVal.isNotEmpty()) slot.name += nVal
                            val aVal = fn.optString("arguments", "")
                            if (aVal.isNotEmpty()) slot.args.append(aVal)
                        }
                    }
                }
            }
        }

        val calls = toolMap.values.filter { it.name.isNotBlank() }.map {
            LlmToolCall(
                id = it.id.ifBlank { "call_${UUID.randomUUID().toString().take(6)}" },
                name = it.name.trim(),
                argumentsJson = it.args.toString().ifBlank { "{}" }
            )
        }
        val finalText = contentBuf.toString().ifEmpty { null }
        if (compTok == 0 && finalText != null) compTok = MemoryMath.approxTokens(finalText)
        return LlmResponse(
            content = finalText,
            reasoningContent = reasoningBuf.toString().ifEmpty { null },
            toolCalls = calls,
            promptTokens = promptTok,
            completionTokens = compTok,
            finishReason = finishReason,
            providerName = "deepseek",
            modelName = resolvedModel
        )
    }

    private fun parseResponse(raw: String, model: String): LlmResponse {
        val root = JSONObject(raw)
        val choice = root.getJSONArray("choices").getJSONObject(0)
        val msg = choice.getJSONObject("message")
        val content = if (msg.isNull("content")) null else msg.optString("content", "").ifEmpty { null }
        val reasoning = if (msg.isNull("reasoning_content")) null else msg.optString("reasoning_content", "").ifEmpty { null }
        val calls = ArrayList<LlmToolCall>()
        val tcArr = msg.optJSONArray("tool_calls")
        if (tcArr != null) {
            for (i in 0 until tcArr.length()) {
                val tc = tcArr.getJSONObject(i)
                val fn = tc.getJSONObject("function")
                calls.add(
                    LlmToolCall(
                        id = tc.optString("id", "call_${UUID.randomUUID().toString().take(6)}"),
                        name = fn.getString("name"),
                        argumentsJson = fn.optString("arguments", "{}")
                    )
                )
            }
        }
        val usage = root.optJSONObject("usage")
        return LlmResponse(
            content = content,
            reasoningContent = reasoning,
            toolCalls = calls,
            promptTokens = usage?.optInt("prompt_tokens", 0) ?: 0,
            completionTokens = usage?.optInt("completion_tokens", 0) ?: 0,
            finishReason = choice.optString("finish_reason", "stop"),
            providerName = "deepseek",
            modelName = root.optString("model", model)
        )
    }

    suspend fun ping(settings: SettingsDto): Pair<Boolean, String> {
        return try {
            val msgs = JSONArray().put(JSONObject().put("role", "user").put("content", "hi, reply with ok"))
            val res = complete(LlmRequest(msgs, null, temperature = 0.0, maxTokens = 8), settings)
            true to "连接成功 · ${res.modelName}（响应：${res.content?.trim()?.take(20) ?: "ok"}）"
        } catch (e: Exception) {
            false to (e.message ?: "连接失败")
        }
    }
}
