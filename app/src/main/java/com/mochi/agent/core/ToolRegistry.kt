package com.mochi.agent.core

import com.mochi.agent.model.*
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

data class ToolExecutionResult(
    val ok: Boolean,
    val resultJson: String,
    val badge: ToolBadgeDto? = null,
    val suggestedMood: String? = null,
    val quickReplies: List<String>? = null
)

/**
 * Typed OpenAI/DeepSeek Function-Calling Tool Registry with runtime argument validation
 * and concrete side effects against SQLite, AffectEngine, RoomState, and Timer.
 */
class ToolRegistry(
    private val repo: MemoryRepository,
    private val onTimerControl: (action: String, activity: String, minutes: Int) -> TimerDto
) {
    fun buildOpenAiToolsSchema(): JSONArray {
        return JSONArray().apply {
            put(fn("upsert_core_memory", "更新常驻上下文的 MemGPT 核心用户画像块（Core Memory 知识三元组）。当用户透露长期身份、饮食过敏/禁忌（如花生过敏）、核心饮品口味变更、作息习惯或重要雷点时必须调用，确保跨轮对话 100% 永不遗忘并主动预警。", obj(
                "slot_key" to prop("string", "英文槽位键，如 diet_allergy / drink_preference / work_role / sleep_habit"),
                "label" to prop("string", "简短中文维度名，如 饮食禁忌 / 饮品偏好 / 作息特征"),
                "value" to prop("string", "最新核心事实描述"),
                "user_summary" to prop("string", "可选：更新一句话用户整体画像摘要")
            ), listOf("slot_key", "label", "value")))

            put(fn("recall_memories", "按需深度检索用户的长期记忆、历史偏好、约定与吐槽（自动排除私密悄悄话树洞）。", obj(
                "query" to prop("string", "检索关键词或问题"),
                "limit" to prop("integer", "返回条数 1-6")
            ), listOf("query")))

            put(fn("save_memory", "保存用户新的长期偏好事实(semantic)或值得纪念的事件(episodic)。系统会自动去重并在同类偏好变更时覆盖旧记忆。", obj(
                "type" to enumProp("semantic|episodic", "semantic=偏好/习惯/事实; episodic=具体事件/回忆"),
                "content" to prop("string", "精炼的一句话记忆内容"),
                "importance" to prop("number", "重要度 0.1-1.0"),
                "valence" to prop("number", "情绪效价 -1.0到1.0"),
                "tags" to arrayProp("string", "1-3个简短标签")
            ), listOf("type", "content", "importance")))

            put(fn("track_open_loop", "记录尚未闭环的约定、吐槽或困扰，供后台主动关心引擎在合适时机跟进。", obj(
                "category" to enumProp("promise|vent|issue", "promise=约定; vent=吐槽; issue=待解决困扰"),
                "summary" to prop("string", "一句话概括"),
                "urgency" to prop("number", "紧急度 0.1-1.0"),
                "due_in_minutes" to prop("integer", "预计多少分钟后适合关心，可选")
            ), listOf("category", "summary", "urgency")))

            put(fn("resolve_open_loop", "当用户反馈之前的约定已完成或困扰已解决时，闭环该事项。", obj(
                "query" to prop("string", "待闭环事项的关键词或ID"),
                "outcome" to prop("string", "解决结果简述")
            ), listOf("query", "outcome")))

            put(fn("set_mood_and_expression", "调整伴侣的内部 PAD 情绪状态与实时立绘表情（同步至小屋与桌面悬浮窗）。", obj(
                "mood" to enumProp("idle|happy|shy|thinking|sassy|sleepy", "目标表情立绘"),
                "valence_delta" to prop("number", "效价变化 -0.4到0.4"),
                "arousal_delta" to prop("number", "唤醒度变化 -0.4到0.4"),
                "affinity_delta" to prop("number", "好感度变化 -2到4"),
                "reason" to prop("string", "情绪变化原因（简短）")
            ), listOf("mood", "valence_delta", "arousal_delta", "reason")))

            put(fn("control_companion_timer", "开启、暂停、继续或结束陪伴计时器（同步到灵动岛与系统通知栏）。", obj(
                "action" to enumProp("start|pause|resume|stop", "计时器动作"),
                "activity" to enumProp("focus|watch_drama|gaming|sleep", "陪伴场景"),
                "duration_minutes" to prop("integer", "时长（分钟，1-180）")
            ), listOf("action")))

            put(fn("change_room_scene", "切换小屋背景氛围。", obj(
                "theme" to enumProp("sunset|rainy|sakura|starry", "sunset=夕阳; rainy=雨夜; sakura=樱花; starry=星空")
            ), listOf("theme")))

            put(fn("write_journal_entry", "以麻薯的口吻往今日自主动态手账里写一条小记录。", obj(
                "activity" to prop("string", "简短标题"),
                "note" to prop("string", "1-2句小日记"),
                "mood_label" to prop("string", "心情词，如 软乎乎/小得意")
            ), listOf("activity", "note")))

            put(fn("suggest_quick_replies", "为用户提供 2-3 个自然、口语化、不超过 8 字的快捷回复反应（如“抱抱”“你在干嘛呀”“才没有”）。", obj(
                "options" to arrayProp("string", "2-3条不超过8字的口语化简短回应")
            ), listOf("options")))
        }
    }

    fun execute(name: String, rawArgsJson: String, currentAffect: AffectDto, persona: PersonaDto): ToolExecutionResult {
        val args = try {
            if (rawArgsJson.isBlank()) JSONObject() else JSONObject(rawArgsJson)
        } catch (e: Exception) {
            return ToolExecutionResult(
                ok = false,
                resultJson = JSONObject().put("error", "INVALID_JSON: ${e.message}. Please pass a valid JSON object matching the schema.").toString()
            )
        }

        return when (name) {
            "upsert_core_memory" -> {
                val slotKey = args.optString("slot_key", "").trim()
                val label = args.optString("label", "核心记忆").trim()
                val value = args.optString("value", "").trim()
                if (value.isEmpty()) return err("value is required")
                val summaryPatch = args.optString("user_summary", "").trim().ifEmpty { null }
                val updated = repo.upsertCoreTriple(slotKey.ifEmpty { label }, label, value, summaryPatch)
                AgentEventBus.emit("core_memory_updated", mapOf("coreMemory" to updated))
                ToolExecutionResult(
                    ok = true,
                    resultJson = JSONObject().put("updated", true).put("slot_key", slotKey).put("total_triples", updated.triples.size).toString(),
                    badge = ToolBadgeDto(name, "核心画像", "${label}：${value.take(16)}")
                )
            }

            "recall_memories" -> {
                val query = args.optString("query", "").trim()
                if (query.isEmpty()) return err("query is required")
                val limit = args.optInt("limit", 4).coerceIn(1, 6)
                val res = repo.searchMemories(query, currentAffect.valence, includeSecrets = false, limit = limit, bumpAccess = true)
                val arr = JSONArray()
                for (h in res.hits) {
                    arr.put(JSONObject()
                        .put("id", h.memory.id)
                        .put("type", h.memory.type)
                        .put("status", h.memory.status)
                        .put("content", h.memory.content)
                        .put("score", h.totalScore))
                }
                ToolExecutionResult(
                    ok = true,
                    resultJson = JSONObject().put("hits", arr).put("excluded_secrets", res.excludedSecretsCount).toString(),
                    badge = ToolBadgeDto(name, "深度回忆", "检索「${query}」命中 ${res.hits.size} 条")
                )
            }

            "save_memory" -> {
                val type = args.optString("type", "episodic").takeIf { it in setOf("semantic", "episodic") }
                    ?: return err("type must be semantic or episodic")
                val content = args.optString("content", "").trim()
                if (content.length < 2) return err("content is required")
                val imp = args.optDouble("importance", 0.65).coerceIn(0.1, 1.0)
                val valc = args.optDouble("valence", 0.0).coerceIn(-1.0, 1.0)
                val tags = jsonToStringList(args.optJSONArray("tags"))
                val outcome = repo.saveMemorySmart(
                    type = type,
                    content = content,
                    category = if (type == "semantic") "preference" else "memory",
                    importance = imp,
                    valence = valc,
                    tags = tags
                )
                AgentEventBus.emit("memory_updated", mapOf(
                    "memories" to repo.getAllPublicMemories(),
                    "openLoops" to repo.getOpenLoops()
                ))
                val label = when (outcome.status) {
                    "superseded" -> "更新旧记忆"
                    "duplicate" -> "强化记忆"
                    else -> "记住新事"
                }
                val summary = if (outcome.status == "superseded") {
                    "覆盖「${outcome.supersededMemory?.content?.take(14)}…」→「${content.take(18)}」"
                } else content.take(24)
                ToolExecutionResult(
                    ok = true,
                    resultJson = JSONObject()
                        .put("status", outcome.status)
                        .put("memory_id", outcome.memory.id)
                        .put("superseded_old", outcome.supersededMemory?.content ?: JSONObject.NULL)
                        .toString(),
                    badge = ToolBadgeDto(name, label, summary)
                )
            }

            "track_open_loop" -> {
                val cat = args.optString("category", "promise").takeIf { it in setOf("promise", "vent", "issue") }
                    ?: return err("category must be promise, vent, or issue")
                val summary = args.optString("summary", "").trim()
                if (summary.length < 2) return err("summary is required")
                val urgency = args.optDouble("urgency", 0.65).coerceIn(0.1, 1.0)
                val dueMin = if (args.has("due_in_minutes") && !args.isNull("due_in_minutes")) args.optInt("due_in_minutes", 120) else 180
                val dueAt = System.currentTimeMillis() + dueMin.coerceIn(1, 10080) * 60_000L
                val outcome = repo.saveMemorySmart(
                    type = "open_loop",
                    category = cat,
                    content = summary,
                    importance = (0.55 + urgency * 0.35).coerceIn(0.5, 0.95),
                    valence = if (cat == "promise") 0.35 else -0.35,
                    urgency = urgency,
                    dueAt = dueAt,
                    tags = listOf(when (cat) { "promise" -> "约定"; "vent" -> "吐槽"; else -> "困扰" })
                )
                AgentEventBus.emit("memory_updated", mapOf(
                    "memories" to repo.getAllPublicMemories(),
                    "openLoops" to repo.getOpenLoops()
                ))
                val catLabel = when (cat) { "promise" -> "记下约定"; "vent" -> "记挂吐槽"; else -> "追踪困扰" }
                ToolExecutionResult(
                    ok = true,
                    resultJson = JSONObject().put("status", outcome.status).put("loop_id", outcome.memory.id).toString(),
                    badge = ToolBadgeDto(name, catLabel, summary.take(24))
                )
            }

            "resolve_open_loop" -> {
                val query = args.optString("query", "").trim()
                val outcome = args.optString("outcome", "").trim()
                if (query.isEmpty()) return err("query is required")
                val resolved = repo.resolveOpenLoop(query, outcome)
                AgentEventBus.emit("memory_updated", mapOf(
                    "memories" to repo.getAllPublicMemories(),
                    "openLoops" to repo.getOpenLoops()
                ))
                if (resolved == null) {
                    ToolExecutionResult(ok = true, resultJson = JSONObject().put("resolved", false).put("note", "no matching active loop").toString())
                } else {
                    ToolExecutionResult(
                        ok = true,
                        resultJson = JSONObject().put("resolved", true).put("loop_id", resolved.id).toString(),
                        badge = ToolBadgeDto(name, "闭环事项", resolved.content.take(22))
                    )
                }
            }

            "set_mood_and_expression" -> {
                val mood = args.optString("mood", "idle").lowercase()
                if (mood !in setOf("idle", "happy", "shy", "thinking", "sassy", "sleepy")) {
                    return err("mood must be one of idle|happy|shy|thinking|sassy|sleepy")
                }
                val vd = args.optDouble("valence_delta", 0.0)
                val ad = args.optDouble("arousal_delta", 0.0)
                val affd = args.optDouble("affinity_delta", 0.0)
                val reason = args.optString("reason", "对话情绪变化")
                val (updated, delta) = AffectEngine.applyShift(currentAffect, persona.presetKey, mood, vd, ad, affd, reason = reason)
                repo.saveAffect(updated)
                AgentEventBus.emit("affect_updated", mapOf("affect" to updated, "delta" to delta))
                ToolExecutionResult(
                    ok = true,
                    resultJson = JSONObject()
                        .put("mood", updated.mood)
                        .put("valence", updated.valence)
                        .put("arousal", updated.arousal)
                        .put("affinity", updated.affinity)
                        .toString(),
                    badge = ToolBadgeDto(name, "情绪变化", "${Catalog.moodLabel(updated.mood)} · $reason".take(26)),
                    suggestedMood = updated.mood
                )
            }

            "control_companion_timer" -> {
                val action = args.optString("action", "start")
                val activity = args.optString("activity", "focus")
                val mins = args.optInt("duration_minutes", 25).coerceIn(1, 180)
                val timer = onTimerControl(action, activity, mins)
                val desc = when (action) {
                    "start" -> "${timer.label} ${mins}分钟"
                    "pause" -> "已暂停 ${timer.label}"
                    "resume" -> "继续 ${timer.label}"
                    else -> "已结束陪伴计时"
                }
                ToolExecutionResult(
                    ok = true,
                    resultJson = JsonCodec.toJson(timer),
                    badge = ToolBadgeDto(name, "陪伴计时", desc)
                )
            }

            "change_room_scene" -> {
                val theme = args.optString("theme", "sunset")
                val meta = Catalog.themeById(theme) ?: return err("theme must be sunset|rainy|sakura|starry")
                val updated = repo.getRoom().copy(theme = meta.id, statusPill = meta.statusPill)
                repo.saveRoom(updated)
                AgentEventBus.emit("room_updated", mapOf("room" to updated))
                ToolExecutionResult(
                    ok = true,
                    resultJson = JSONObject().put("theme", meta.id).put("name", meta.name).toString(),
                    badge = ToolBadgeDto(name, "切换场景", meta.name)
                )
            }

            "write_journal_entry" -> {
                val activity = args.optString("activity", "记了一笔").trim()
                val note = args.optString("note", "").trim()
                if (note.isEmpty()) return err("note is required")
                val moodLabel = args.optString("mood_label", "软乎乎")
                val timeLabel = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date())
                val entry = JournalEntryDto("j_${UUID.randomUUID().toString().take(6)}", timeLabel, moodLabel, activity, note, System.currentTimeMillis())
                repo.addJournalEntry(entry)
                AgentEventBus.emit("journal_updated", mapOf("journal" to repo.getJournal()))
                ToolExecutionResult(
                    ok = true,
                    resultJson = JSONObject().put("saved", true).put("id", entry.id).toString(),
                    badge = ToolBadgeDto(name, "写进手账", activity.take(18))
                )
            }

            "suggest_quick_replies" -> {
                val opts = jsonToStringList(args.optJSONArray("options")).take(3)
                ToolExecutionResult(
                    ok = true,
                    resultJson = JSONObject().put("count", opts.size).toString(),
                    quickReplies = opts
                )
            }

            else -> err("Unknown tool: $name")
        }
    }

    private fun err(msg: String) = ToolExecutionResult(false, JSONObject().put("error", msg).toString())

    private fun jsonToStringList(arr: JSONArray?): List<String> {
        if (arr == null) return emptyList()
        val out = ArrayList<String>()
        for (i in 0 until arr.length()) {
            val s = arr.optString(i, "").trim()
            if (s.isNotEmpty()) out.add(s)
        }
        return out
    }

    private fun fn(name: String, description: String, properties: JSONObject, required: List<String>): JSONObject {
        val params = JSONObject()
            .put("type", "object")
            .put("properties", properties)
            .put("required", JSONArray(required))
        return JSONObject()
            .put("type", "function")
            .put("function", JSONObject().put("name", name).put("description", description).put("parameters", params))
    }

    private fun obj(vararg pairs: Pair<String, JSONObject>): JSONObject {
        val o = JSONObject()
        for ((k, v) in pairs) o.put(k, v)
        return o
    }

    private fun prop(type: String, desc: String) = JSONObject().put("type", type).put("description", desc)
    private fun enumProp(pipeValues: String, desc: String) =
        JSONObject().put("type", "string").put("enum", JSONArray(pipeValues.split("|"))).put("description", desc)
    private fun arrayProp(itemType: String, desc: String) =
        JSONObject().put("type", "array").put("items", JSONObject().put("type", itemType)).put("description", desc)
}
