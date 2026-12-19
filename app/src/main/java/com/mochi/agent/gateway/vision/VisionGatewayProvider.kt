package com.mochi.agent.gateway.vision

import com.mochi.agent.model.SettingsDto
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Category 4 Gateway Contract & Client: Multimodal Image Understanding (Vision / VLM).
 */
interface VisionProvider {
    val id: String
    suspend fun describeImage(imageDataUrl: String, caption: String, settings: SettingsDto): String
}

class VisionGatewayProvider : VisionProvider {
    override val id: String = "vlm-openai-compat"

    private val client = OkHttpClient.Builder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .build()
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    override suspend fun describeImage(imageDataUrl: String, caption: String, settings: SettingsDto): String {
        val base = settings.gatewayUrl.trim().trimEnd('/')
        if (base.isBlank()) return caption
        return runCatching {
            val payload = JSONObject()
                .put("imageDataUrl", imageDataUrl)
                .put("caption", caption)
            val req = Request.Builder()
                .url("$base/v1/vision/analyze")
                .post(payload.toString().toRequestBody(jsonMedia))
                .build()
            client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@use caption
                val obj = JSONObject(resp.body?.string() ?: "{}")
                obj.optString("visualSummary", caption).ifBlank { caption }
            }
        }.getOrDefault(caption)
    }
}
