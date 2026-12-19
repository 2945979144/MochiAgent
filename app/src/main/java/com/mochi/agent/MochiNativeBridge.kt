package com.mochi.agent

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.webkit.JavascriptInterface
import com.mochi.agent.core.AgentEventBus
import com.mochi.agent.core.AppRuntime
import com.mochi.agent.core.JsonCodec
import com.mochi.agent.model.PersonaDto
import com.mochi.agent.model.SettingsDto
import com.mochi.agent.model.SimulationRequest
import org.json.JSONObject

class MochiNativeBridge(
    private val activity: MainActivity,
    private val runtime: AppRuntime
) {
    @JavascriptInterface
    fun getBootstrapState(): String = JsonCodec.toJson(runtime.buildSnapshot())

    @JavascriptInterface
    fun sendMessage(text: String, source: String): String {
        val traceId = runtime.orchestrator.handleUserMessage(text, source.ifBlank { "room" })
        return JSONObject().put("ok", true).put("traceId", traceId).toString()
    }

    @JavascriptInterface
    fun sendPhotoMessage(caption: String, imageUrl: String, visualSummary: String, source: String): String {
        val traceId = runtime.orchestrator.handleUserPhotoMessage(caption, imageUrl, visualSummary, source.ifBlank { "room" })
        return JSONObject().put("ok", true).put("traceId", traceId).toString()
    }

    @JavascriptInterface
    fun interact(actionJson: String): String = runtime.handleInteraction(actionJson).toString()

    @JavascriptInterface
    fun savePersona(personaJson: String): String {
        val incoming = runCatching { JsonCodec.gson.fromJson(personaJson, PersonaDto::class.java) }.getOrNull()
            ?: return JSONObject().put("ok", false).put("error", "invalid persona json").toString()
        runtime.orchestrator.runSoulReSync(incoming)
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun saveSecret(content: String, pin: String): String {
        if (pin != runtime.repo.getSecretPin()) {
            return JSONObject().put("ok", false).put("error", "树洞密码不正确").toString()
        }
        val clean = content.trim()
        if (clean.isEmpty()) return JSONObject().put("ok", false).put("error", "内容不能为空").toString()
        val reply = runtime.orchestrator.generateSecretReply(clean)
        val secret = runtime.repo.saveSecret(clean, reply)
        return JsonCodec.toJson(mapOf("ok" to true, "secret" to secret, "reply" to reply, "secretCount" to runtime.repo.getSecretCount()))
    }

    @JavascriptInterface
    fun getSecrets(pin: String): String {
        if (pin != runtime.repo.getSecretPin()) {
            return JSONObject().put("ok", false).put("error", "口令不太对哦，再试一次吧").toString()
        }
        return JsonCodec.toJson(mapOf("ok" to true, "secrets" to runtime.repo.getSecrets()))
    }

    @JavascriptInterface
    fun updateSecretPin(oldPin: String, newPin: String): String {
        if (runtime.repo.hasCustomPin() && oldPin != runtime.repo.getSecretPin()) {
            return JSONObject().put("ok", false).put("error", "原口令不正确").toString()
        }
        val clean = newPin.trim()
        if (clean.length != 4 || clean.any { !it.isDigit() }) {
            return JSONObject().put("ok", false).put("error", "请输入 4 位数字口令").toString()
        }
        runtime.repo.setSecretPin(clean, markCustom = true)
        val snap = runtime.buildSnapshot()
        AgentEventBus.emit("snapshot", mapOf("data" to snap))
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun queryMemories(query: String, includeSecrets: Boolean, limit: Int): String {
        val affect = runtime.repo.getAffect()
        val res = runtime.repo.searchMemories(
            query = query,
            currentValence = affect.valence,
            includeSecrets = includeSecrets,
            includeInactive = true,
            limit = limit.coerceIn(1, 30),
            bumpAccess = false
        )
        return JsonCodec.toJson(res)
    }

    @JavascriptInterface
    fun evaluateProactive(simJson: String): String {
        val sim = runCatching {
            if (simJson.isBlank()) SimulationRequest() else JsonCodec.gson.fromJson(simJson, SimulationRequest::class.java)
        }.getOrDefault(SimulationRequest())
        val (scheduled, eval) = runtime.orchestrator.evaluateProactive(sim)
        return JsonCodec.toJson(mapOf(
            "ok" to true,
            "scheduled" to scheduled,
            "eval" to eval,
            "proactiveStatus" to runtime.getProactiveStatus()
        ))
    }

    @JavascriptInterface
    fun dismissProactive(ignored: Boolean): String {
        val (streak, _, _) = runtime.repo.getProactiveMeta()
        runtime.repo.setIgnoredStreak(if (ignored) streak + 1 else 0)
        return JsonCodec.toJson(mapOf("ok" to true, "proactiveStatus" to runtime.getProactiveStatus()))
    }

    @JavascriptInterface
    fun resetIgnoredStreak(): String {
        runtime.repo.setIgnoredStreak(0)
        return JsonCodec.toJson(mapOf("ok" to true, "proactiveStatus" to runtime.getProactiveStatus()))
    }

    @JavascriptInterface
    fun updateSettings(settingsJson: String): String {
        val current = runtime.repo.getSettings()
        val incoming = runCatching { JsonCodec.gson.fromJson(settingsJson, SettingsDto::class.java) }.getOrNull()
            ?: return JSONObject().put("ok", false).toString()
        val merged = incoming.copy(
            apiKey = incoming.apiKey.trim().ifEmpty { if (incoming.hasApiKey) current.apiKey else "" },
            baseUrl = incoming.baseUrl.trim().ifEmpty { "https://api.deepseek.com/v1" },
            model = incoming.model.trim().ifEmpty { "deepseek-chat" }
        )
        runtime.repo.saveSettings(merged)
        AgentEventBus.toast("设置已保存", "success")
        return JsonCodec.toJson(mapOf("ok" to true, "settings" to runtime.repo.getSettings()))
    }

    private fun effectiveModeLabel(s: SettingsDto): String = when {
        s.mode == "demo" -> "离线 Demo 管道"
        s.apiKey.isNotBlank() -> "DeepSeek Live · ${s.model}"
        else -> "自动回退 Demo 管道"
    }

    @JavascriptInterface
    fun testConnection(): String {
        runtime.orchestrator.testDeepSeekConnection()
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun toggleOverlay(enable: Boolean): String {
        val perms = runtime.getPermissions()
        if (enable && !perms.overlay) {
            activity.runOnUiThread { activity.openOverlayPermissionSettings() }
            return JSONObject().put("ok", false).put("running", false).put("needsPermission", true).toString()
        }
        activity.runOnUiThread { activity.setOverlayRunning(enable) }
        return JSONObject().put("ok", true).put("running", enable).put("needsPermission", false).toString()
    }

    @JavascriptInterface
    fun requestOverlayPermission(): String {
        activity.runOnUiThread { activity.openOverlayPermissionSettings() }
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun requestUsageStatsPermission(): String {
        activity.runOnUiThread { activity.openUsageStatsSettings() }
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun requestNotificationPermission(): String {
        activity.runOnUiThread { activity.requestNotifPermissionIfNeeded() }
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun refreshPermissions(): String = JsonCodec.toJson(runtime.getPermissions())

    @JavascriptInterface
    fun resetDemoData(): String {
        runtime.repo.resetDemoDataKeepKey()
        val snap = runtime.buildSnapshot()
        AgentEventBus.emit("snapshot", mapOf("data" to snap))
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun completeOnboarding(payloadJson: String): String {
        val obj = runCatching { JSONObject(payloadJson) }.getOrDefault(JSONObject())
        runtime.repo.completeOnboarding(
            userNicknameRaw = obj.optString("userNickname", ""),
            petNameRaw = obj.optString("petName", "麻薯"),
            recentState = obj.optString("recentState", "chat")
        )
        val snap = runtime.buildSnapshot()
        AgentEventBus.emit("snapshot", mapOf("data" to snap))
        return JsonCodec.toJson(mapOf("ok" to true, "snapshot" to snap))
    }

    @JavascriptInterface
    fun loadDemoArchive(): String {
        runtime.repo.loadDemoArchiveKeepKey()
        val snap = runtime.buildSnapshot()
        AgentEventBus.emit("snapshot", mapOf("data" to snap))
        AgentEventBus.toast("已载入演示存档", "success")
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun exportTraces(): String {
        val json = JsonCodec.toJson(runtime.repo.getTraces(30))
        copyToClipboard(json)
        AgentEventBus.toast("已复制最近执行 Trace JSON 到剪贴板", "success")
        return json
    }

    @JavascriptInterface
    fun copyToClipboard(text: String) {
        val cm = activity.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
        cm.setPrimaryClip(ClipData.newPlainText("MochiAgent", text))
    }

    @JavascriptInterface
    fun minimizeToHome() {
        activity.runOnUiThread {
            if (runtime.getPermissions().overlay && !runtime.overlayState.running) {
                activity.setOverlayRunning(true)
            }
            activity.moveTaskToBack(true)
        }
    }

    @JavascriptInterface
    fun isVoiceRecognitionAvailable(): Boolean = activity.isNativeVoiceRecognitionAvailable()

    @JavascriptInterface
    fun startVoiceListening(): String {
        activity.startNativeVoiceListening()
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun stopVoiceListening(): String {
        activity.stopNativeVoiceListening()
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun speakTts(text: String, pitch: Float, rate: Float): String {
        val ok = activity.speakNativeTts(text, pitch, rate)
        return JSONObject().put("ok", ok).toString()
    }

    @JavascriptInterface
    fun stopTts(): String {
        activity.stopNativeTts()
        return JSONObject().put("ok", true).toString()
    }

    @JavascriptInterface
    fun vibrateTick(kind: String) {
        activity.performGentleHaptic(kind)
    }
}
