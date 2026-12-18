package com.mochi.agent.core

import com.mochi.agent.model.PersonaDto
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

interface LlmProvider {
    val name: String
    suspend fun complete(request: LlmRequest, settings: SettingsDto): LlmResponse
}

/**
 * Real OpenAI/DeepSeek-compatible HTTP client with exponential backoff on 429/5xx,
 * strict tool-calling support, and reasoning_content capture for deepseek-reasoner.
 */
class DeepSeekProvider : LlmProvider {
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

/**
 * Deterministic offline Agent provider used ONLY when no API key is configured or Demo mode is chosen.
 * IMPORTANT: It emits REAL ToolCalls through the exact same ReAct loop, ToolRegistry, SQLite memory store,
 * AffectEngine, and TraceLogger — so offline evaluation exercises the genuine Agent runtime.
 */
class ScriptedDemoProvider : LlmProvider {
    override val name: String = "demo"

    override suspend fun complete(request: LlmRequest, settings: SettingsDto): LlmResponse {
        kotlinx.coroutines.delay(if ((request.turnHint?.round ?: 0) == 0) 260L else 190L)
        val hint = request.turnHint ?: return LlmResponse(
            content = "收到啦，我已经记在心里了～",
            providerName = "demo",
            modelName = "mochi-demo-pipeline"
        )
        val text = hint.userText.trim()
        val p = hint.persona
        val nick = p.userNickname
        val preset = p.presetKey
        val approxPrompt = MemoryMath.approxTokens(request.messages.toString())

        fun call(name: String, args: JSONObject) =
            LlmToolCall("call_${UUID.randomUUID().toString().take(6)}", name, args.toString())

        // Round 0: emit authentic tool calls based on user intent
        if (hint.round == 0 && request.tools != null) {
            val calls = ArrayList<LlmToolCall>()
            val reasoning = StringBuilder()

            when {
                text.contains("[EVENT:POKE]") -> {
                    if (preset == "tsundere") {
                        calls.add(call("set_mood_and_expression", JSONObject().put("mood", "sassy").put("valence_delta", 0.08).put("arousal_delta", 0.16).put("affinity_delta", 0.5).put("reason", "被戳了头，嘴硬但暗爽")))
                    } else {
                        calls.add(call("set_mood_and_expression", JSONObject().put("mood", "shy").put("valence_delta", 0.18).put("arousal_delta", 0.06).put("affinity_delta", 0.8).put("reason", "被温柔摸摸头")))
                    }
                    reasoning.append("感知到触控摸头事件，按人设 [$preset] 触发轻微 PAD 情绪偏移。")
                }

                text.contains("[EVENT:FEED:") -> {
                    val itemId = text.substringAfter("[EVENT:FEED:").substringBefore("]")
                    val isDisliked = itemId in p.dislikedFoodIds
                    if (isDisliked) {
                        calls.add(call("set_mood_and_expression", JSONObject().put("mood", "sassy").put("valence_delta", -0.26).put("arousal_delta", 0.28).put("affinity_delta", -0.5).put("reason", "被投喂了讨厌的苦瓜青汁")))
                    } else {
                        calls.add(call("set_mood_and_expression", JSONObject().put("mood", "happy").put("valence_delta", 0.26).put("arousal_delta", 0.20).put("affinity_delta", 2.0).put("reason", "吃到喜欢的投喂")))
                    }
                    reasoning.append("校验食物偏好表，item=$itemId, disliked=${isDisliked}。")
                }

                text.contains("[EVENT:GIFT:") -> {
                    val giftName = text.substringAfter("[EVENT:GIFT:").substringBefore("]")
                    calls.add(call("set_mood_and_expression", JSONObject().put("mood", "happy").put("valence_delta", 0.32).put("arousal_delta", 0.26).put("affinity_delta", 3.5).put("reason", "收到礼物：$giftName")))
                    calls.add(call("save_memory", JSONObject().put("type", "episodic").put("content", "${nick}送了我一份「${giftName}」，已经摆进小屋啦。").put("importance", 0.82).put("valence", 0.85).put("tags", JSONArray(listOf("礼物", giftName)))))
                    reasoning.append("收到永久礼物，同步提升好感度并写入 episodic 长期记忆。")
                }

                listOf("小傻子", "笨蛋", "傻瓜", "蠢", "白痴").any { it in text } -> {
                    calls.add(call("set_mood_and_expression", JSONObject()
                        .put("mood", "sassy")
                        .put("valence_delta", if (preset == "tsundere") 0.05 else -0.08)
                        .put("arousal_delta", 0.24)
                        .put("affinity_delta", 0.5)
                        .put("reason", "被调侃称呼，触发俏皮反击")))
                    calls.add(call("suggest_quick_replies", JSONObject().put("options", JSONArray(listOf("错了错了，请你吃松饼", "哼，我就爱逗你", "好吧快去睡觉")))))
                    reasoning.append("识别到俏皮调侃，结合人设 [$preset] 切换 sassy 表情并生成对应反差语气。")
                }

                listOf("戒掉", "改喝", "只喝", "燕麦拿铁", "不喝美式", "换成拿铁").any { it in text } -> {
                    calls.add(call("save_memory", JSONObject()
                        .put("type", "semantic")
                        .put("content", "${nick}最近戒掉美式咖啡了，现在改喝无糖燕麦拿铁。")
                        .put("importance", 0.86)
                        .put("valence", 0.2)
                        .put("tags", JSONArray(listOf("咖啡", "饮品偏好", "燕麦拿铁")))))
                    calls.add(call("set_mood_and_expression", JSONObject().put("mood", "thinking").put("valence_delta", 0.08).put("arousal_delta", 0.05).put("affinity_delta", 1.0).put("reason", "检测到饮品偏好变更并更新记忆")))
                    calls.add(call("suggest_quick_replies", JSONObject().put("options", JSONArray(listOf("那你现在记得我喝什么吗", "顺便帮我记个周末约定")))))
                    reasoning.append("检测到语义偏好变更，调用 save_memory 触发 topicKey=drink_preference 冲突消解与 supersede。")
                }

                listOf("喝什么", "什么咖啡", "记得我", "还记得").any { it in text } -> {
                    val q = if (text.contains("咖啡") || text.contains("喝")) "咖啡 饮品" else "偏好 约定 回忆"
                    calls.add(call("recall_memories", JSONObject().put("query", q).put("limit", 4)))
                    calls.add(call("set_mood_and_expression", JSONObject().put("mood", "happy").put("valence_delta", 0.14).put("arousal_delta", 0.12).put("affinity_delta", 0.6).put("reason", "主动检索长期记忆回应")))
                    reasoning.append("用户询问历史偏好，触发按需 recall_memories 深度检索最新 active 记忆。")
                }

                listOf("看剧", "追剧", "专注", "打游戏", "开黑", "哄睡").any { it in text } -> {
                    val act = when {
                        text.contains("看剧") || text.contains("追剧") -> "watch_drama"
                        text.contains("游戏") || text.contains("开黑") -> "gaming"
                        text.contains("哄睡") -> "sleep"
                        else -> "focus"
                    }
                    val mins = Regex("(\\d+)").find(text)?.groupValues?.get(1)?.toIntOrNull()?.coerceIn(1, 180) ?: 25
                    if (text.contains("雨夜") || text.contains("下雨")) {
                        calls.add(call("change_room_scene", JSONObject().put("theme", "rainy")))
                    } else if (text.contains("星空")) {
                        calls.add(call("change_room_scene", JSONObject().put("theme", "starry")))
                    } else if (text.contains("樱花")) {
                        calls.add(call("change_room_scene", JSONObject().put("theme", "sakura")))
                    } else if (text.contains("夕阳")) {
                        calls.add(call("change_room_scene", JSONObject().put("theme", "sunset")))
                    }
                    calls.add(call("control_companion_timer", JSONObject().put("action", "start").put("activity", act).put("duration_minutes", mins)))
                    if (text.contains("累") || text.contains("加班")) {
                        calls.add(call("track_open_loop", JSONObject().put("category", "vent").put("summary", "今天加班很累，需要好好放松休息。").put("urgency", 0.68).put("due_in_minutes", 90)))
                    }
                    calls.add(call("set_mood_and_expression", JSONObject().put("mood", "happy").put("valence_delta", 0.16).put("arousal_delta", 0.08).put("affinity_delta", 1.5).put("reason", "开启陪伴模式联动场景")))
                    reasoning.append("识别到多工具联动请求：场景切换 + 陪伴计时器 ($act, ${mins}m) + 情绪同步。")
                }

                listOf("雨夜", "樱花", "星空", "夕阳").any { it in text } -> {
                    val theme = when {
                        text.contains("雨夜") -> "rainy"
                        text.contains("樱花") -> "sakura"
                        text.contains("星空") -> "starry"
                        else -> "sunset"
                    }
                    calls.add(call("change_room_scene", JSONObject().put("theme", theme)))
                    calls.add(call("set_mood_and_expression", JSONObject().put("mood", "idle").put("valence_delta", 0.12).put("arousal_delta", -0.05).put("affinity_delta", 0.6).put("reason", "切换房间氛围")))
                    reasoning.append("调用 change_room_scene 切换主题至 ${theme}。")
                }

                listOf("面试", "周末", "想去", "约定", "记得提醒", "舒芙蕾").any { it in text } -> {
                    if (text.contains("舒芙蕾") || text.contains("周末")) {
                        calls.add(call("track_open_loop", JSONObject().put("category", "promise").put("summary", text.take(44)).put("urgency", 0.78).put("due_in_minutes", 180)))
                    }
                    if (text.contains("面试")) {
                        calls.add(call("track_open_loop", JSONObject().put("category", "issue").put("summary", "明天早起准备重要面试，记得提前加油和复盘。").put("urgency", 0.88).put("due_in_minutes", 60)))
                    }
                    calls.add(call("write_journal_entry", JSONObject().put("activity", "记下新约定").put("mood_label", "期待").put("note", "${nick}说：${text.take(36)}，我已经用荧光笔画在手账里啦！")))
                    calls.add(call("set_mood_and_expression", JSONObject().put("mood", "happy").put("valence_delta", 0.22).put("arousal_delta", 0.18).put("affinity_delta", 1.2).put("reason", "记录了新的共同约定与待办")))
                    reasoning.append("识别到未闭环承诺/重要事件，写入 open_loop 并同步记录到自主手账。")
                }

                listOf("通过了", "搞定了", "解决了", "睡好了", "吃完了").any { it in text } -> {
                    calls.add(call("resolve_open_loop", JSONObject().put("query", text).put("outcome", "用户反馈已顺利完成")))
                    calls.add(call("set_mood_and_expression", JSONObject().put("mood", "happy").put("valence_delta", 0.30).put("arousal_delta", 0.25).put("affinity_delta", 2.0).put("reason", "事项顺利闭环，替对方开心")))
                    reasoning.append("检测到事项闭环反馈，调用 resolve_open_loop 更新状态为 resolved。")
                }

                listOf("好累", "疲惫", "烦", "崩溃", "难过", "失眠", "睡不着", "加班").any { it in text } -> {
                    calls.add(call("track_open_loop", JSONObject().put("category", "vent").put("summary", text.take(48)).put("urgency", 0.72).put("due_in_minutes", 120)))
                    calls.add(call("set_mood_and_expression", JSONObject().put("mood", "sleepy").put("valence_delta", -0.10).put("arousal_delta", -0.16).put("affinity_delta", 1.2).put("reason", "共情对方的疲惫，放柔语气")))
                    calls.add(call("suggest_quick_replies", JSONObject().put("options", JSONArray(listOf("换雨夜陪我看剧25分钟", "抱抱我吧", "只是想吐槽一下")))))
                    reasoning.append("检测到低落/疲惫情绪，先共情安抚并写入 vent 类型 open_loop 以便后续跟进。")
                }

                text.contains("[EVENT:PROACTIVE]") -> {
                    // Direct single-pass generation below
                }

                else -> {
                    calls.add(call("set_mood_and_expression", JSONObject().put("mood", "idle").put("valence_delta", 0.08).put("arousal_delta", 0.04).put("affinity_delta", 0.5).put("reason", "日常温暖互动")))
                    reasoning.append("常规日常对话，维持当前人设与情绪基准。")
                }
            }

            if (calls.isNotEmpty()) {
                return LlmResponse(
                    content = null,
                    reasoningContent = reasoning.toString(),
                    toolCalls = calls,
                    promptTokens = approxPrompt,
                    completionTokens = 48 + calls.size * 22,
                    finishReason = "tool_calls",
                    providerName = "demo",
                    modelName = "mochi-demo-pipeline"
                )
            }
        }

        // Round 1 (or single pass): compose crisp persona-matched final reply using tool outputs
        val reply = composeFinalReply(text, preset, nick, hint.source, hint.previousToolResults)
        return LlmResponse(
            content = reply,
            promptTokens = approxPrompt,
            completionTokens = MemoryMath.approxTokens(reply),
            finishReason = "stop",
            providerName = "demo",
            modelName = "mochi-demo-pipeline"
        )
    }

    private fun composeFinalReply(
        text: String,
        preset: String,
        nick: String,
        source: String,
        toolResults: List<Pair<String, String>>
    ): String {
        val compact = source == "overlay"
        return when {
            text.contains("[EVENT:PROACTIVE]") -> {
                val loop = text.substringAfter("LOOP=").substringBefore("|").trim()
                when (preset) {
                    "tsundere" -> "喂，${nick}，别装忙了。上次说的「${loop.take(18)}」有下文没？我才不是特意记着。"
                    "genki" -> "叮咚！$nick 偷瞄你一眼～之前说的「${loop.take(18)}」怎么样啦，要不要现在歇两分钟？"
                    else -> "${nick}，悄悄探头问一句～之前提过的「${loop.take(18)}」，现在好些了吗？忙完记得歇会儿呀。"
                }
            }

            text.contains("[EVENT:POKE]") -> when (preset) {
                "tsundere" -> "干嘛乱戳我头发！……好吧，看在你忙半天的份上，只准多摸一下。"
                "genki" -> "嘿嘿～被${nick}充到电啦！现在精神 120%，要一起干嘛呀？"
                else -> "唔～被${nick}摸摸头好安心呀，耳朵都要软趴趴垂下来啦。"
            }

            text.contains("[EVENT:FEED:bitter_juice]") -> when (preset) {
                "tsundere" -> "你居然敢给我灌苦瓜青汁？！${nick}你今天最好别把桌宠放出来，我要记仇一整晚！"
                "genki" -> "呜哇——好苦好苦！${nick}快拿草莓奶昔救命，我的舌头打结啦！"
                else -> "呜……这杯青汁好苦呀，虽然知道是想让我健康，但下次换蜂蜜松饼好不好？"
            }

            text.contains("[EVENT:FEED:") -> when (preset) {
                "tsundere" -> "哼，算你还有点眼光，味道勉强合格。分你最小的一口好了。"
                "genki" -> "哇塞！！太好吃了吧，直接原地转圈圈！${nick}最懂我啦！"
                else -> "软乎乎的好香甜呀！${nick}每次都知道我最爱吃这个，分你最大的一口～"
            }

            text.contains("[EVENT:GIFT:") -> {
                val g = text.substringAfter("[EVENT:GIFT:").substringBefore("]")
                when (preset) {
                    "tsundere" -> "突然送什么「${g}」……才没有很开心呢。行吧，勉强摆在小屋最显眼的位置。"
                    else -> "谢谢${nick}送的「${g}」！我已经小心摆进小屋地毯上啦，每次抬头都能看见它～"
                }
            }

            listOf("小傻子", "笨蛋", "傻瓜", "蠢").any { it in text } -> when (preset) {
                "tsundere" -> if (compact) "小傻子就小傻子，鱼脑子认了。\n· 你连骂人都没长进\n· 这嘴皮子，欠收拾\n去睡吧，别跟我耗。"
                else "小傻子就小傻子，鱼脑子认了。你连骂人都没长进，这嘴皮子真是欠收拾——行啦，赶紧歇会儿，别跟我耗。"
                "genki" -> "喂！说谁小傻子呢，我可是连你上周喝什么咖啡都记着的天才麻薯！罚你待会儿请我吃松饼！"
                else -> "唔……突然喊人家小傻子，我才不傻呢，只是在你面前比较迷糊嘛。"
            }

            listOf("戒掉", "改喝", "只喝", "燕麦拿铁", "不喝美式").any { it in text } -> {
                val superseded = toolResults.any { it.second.contains("superseded") }
                val note = if (superseded) "把之前那条“冰美式”悄悄划掉更新啦，" else "已经认真记进手账啦，"
                when (preset) {
                    "tsundere" -> "哦，终于肯戒美式了？$note 以后只给你记无糖燕麦拿铁，别过两天又反悔。"
                    else -> "收到！$note 以后就知道${nick}改喝无糖燕麦拿铁啦，这样对胃也温柔一点～"
                }
            }

            listOf("喝什么", "什么咖啡").any { it in text } -> {
                val recalled = toolResults.firstOrNull { it.first == "recall_memories" }?.second ?: ""
                val hasOat = recalled.contains("燕麦拿铁")
                when {
                    hasOat && preset == "tsundere" -> "当然记得，你刚换的口味——无糖燕麦拿铁，以前那杯冰美式我已经帮你划掉了。"
                    hasOat -> "当然记得呀！${nick}最近戒掉冰美式啦，现在只喝无糖燕麦拿铁，我都把旧记录更新好咯～"
                    preset == "tsundere" -> "冰美式呗，下午写代码续命标配。怎么，换口味了就直说。"
                    else -> "记得呀，你平时下午写代码最爱喝冰美式提神～要是最近换口味了也可以随时告诉我哦。"
                }
            }

            listOf("看剧", "追剧", "专注", "打游戏", "哄睡").any { it in text } -> {
                val hasRain = text.contains("雨夜") || text.contains("下雨")
                val sceneStr = if (hasRain) "已经帮你拉上雨夜暖灯，" else ""
                when (preset) {
                    "tsundere" -> "${sceneStr}倒计时也开好了。乖乖歇着吧，期间不许偷偷回工作消息。"
                    else -> if (compact) "${sceneStr}陪伴计时已开启啦，这会儿我就在旁边安静陪你～"
                    else "辛苦啦${nick}！${sceneStr}陪伴计时已经帮你开好咯，现在把烦心事暂时扔到窗外，我窝在这里陪你一起。"
                }
            }

            listOf("面试", "舒芙蕾", "周末", "约定").any { it in text } -> when (preset) {
                "tsundere" -> "行，全记进小本本了。明天面试不许掉链子，等顺顺利利面完，再去吃你的草莓舒芙蕾。"
                else -> "好呀！我都悄悄记进主动关心和手账本里啦～明天面试一定顺顺利利，到点我还会探头给你加油，等周末一起去吃舒芙蕾！"
            }

            listOf("通过了", "搞定了", "解决了", "睡好了").any { it in text } -> when (preset) {
                "tsundere" -> "哼，那不是理所当然的嘛！不过……干得还算漂亮，已帮你把这条划掉啦。"
                else -> "太好啦！！替${nick}松了一大口气，我这就把这条待办打上闪亮的小勾勾～今天必须奖励自己！"
            }

            listOf("好累", "疲惫", "烦", "崩溃", "失眠", "睡不着", "加班").any { it in text } -> when (preset) {
                "tsundere" -> "笨蛋，又硬扛到现在？先停下来喝口温水，剩下的事别自己闷着，说给我听听。"
                else -> if (compact) "抱抱${nick}，今天真的辛苦了，我在桌角一直陪着你呢。"
                else "抱抱${nick}，听起来今天真的消耗了好多电量。先别急着想明天了，要不要我把房间换成雨夜暖灯，陪你放空一会儿？"
            }

            listOf("雨夜", "樱花", "星空", "夕阳").any { it in text } ->
                "好呀，小屋已经换好新氛围啦～这样看着是不是舒服多了？"

            else -> when (preset) {
                "tsundere" -> "听见啦，${nick}。说完了的话，顺便告诉我你今天有没有好好吃饭？"
                "genki" -> "嗯嗯听着呢！${nick}接着说，感觉今天又有什么好玩的小事要存进手账啦！"
                else -> "嗯嗯，${nick}说的我都有认真听着呢～${if (compact) "我就在这儿陪你。" else "不管大事小事，随时都可以跑回来和我念叨呀。"}"
            }
        }
    }
}
