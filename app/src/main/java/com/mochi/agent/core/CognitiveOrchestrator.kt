package com.mochi.agent.core

import com.mochi.agent.gateway.ModelGateway
import com.mochi.agent.gateway.llm.ChatLlmProvider
import com.mochi.agent.gateway.llm.LlmRequest
import com.mochi.agent.gateway.llm.LlmTurnHint
import com.mochi.agent.model.*
import kotlinx.coroutines.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Dual-Loop Cognitive Agent Orchestrator.
 * - System 1 (Fast Reactive): Perception -> Hybrid RAG -> Token-Budgeted Assembly -> Bounded ReAct Tool Loop
 *   (with malformed-JSON self-healing & fallback) -> Final Response -> Affect & Surface Sync.
 * - System 2 (Slow Autonomous): Non-blocking background Memory Consolidation + Proactive Heartbeat.
 */
class CognitiveOrchestrator(
    private val repo: MemoryRepository,
    private val toolRegistry: ToolRegistry,
    private val gateway: ModelGateway,
    private val readForegroundApp: () -> Pair<String, Int>,
    private val onProactiveDeliver: (eval: ProactiveEvalDto, message: MessageDto) -> Unit
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var scheduledProactiveJob: Job? = null
    private val deepSeek get() = gateway.deepSeekLlm
    private val demo get() = gateway.demoLlm

    private fun chooseProvider(settings: SettingsDto): ChatLlmProvider =
        gateway.selectChatLlm(settings)

    fun handleUserMessage(text: String, source: String): String {
        val clean = text.trim()
        if (clean.isEmpty()) return ""
        val traceId = "tr_${UUID.randomUUID().toString().take(8)}"
        val now = System.currentTimeMillis()

        // User replied -> clear proactive ignored streak
        repo.setIgnoredStreak(0)

        val userMsg = MessageDto(
            id = "msg_${UUID.randomUUID().toString().take(8)}",
            role = "user",
            content = clean,
            source = source,
            createdAt = now
        )
        repo.addMessage(userMsg)
        AgentEventBus.emit("message_added", mapOf("message" to userMsg))

        scope.launch {
            runReactivePipeline(traceId, kind = "turn", source = source, promptText = clean, visibleInput = clean)
        }
        return traceId
    }

    fun handleUserPhotoMessage(caption: String, imageUrl: String, visualSummary: String, source: String): String {
        val traceId = "tr_${UUID.randomUUID().toString().take(8)}"
        val now = System.currentTimeMillis()
        repo.setIgnoredStreak(0)
        val displayCaption = caption.trim().ifEmpty { "分享了一张照片" }
        val userMsg = MessageDto(
            id = "msg_${UUID.randomUUID().toString().take(8)}",
            role = "user",
            content = displayCaption,
            source = source,
            imageUrl = imageUrl,
            visualSummary = visualSummary,
            createdAt = now
        )
        repo.addMessage(userMsg)
        AgentEventBus.emit("message_added", mapOf("message" to userMsg))

        val richPrompt = "[用户发来一张真实照片 | 端侧视觉感知：$visualSummary]\n用户配文：$displayCaption"
        scope.launch {
            runReactivePipeline(traceId, kind = "turn", source = source, promptText = richPrompt, visibleInput = "📷 $displayCaption")
        }
        return traceId
    }

    fun handlePerceptionEvent(eventTag: String, visibleLabel: String, source: String): String {
        val traceId = "tr_${UUID.randomUUID().toString().take(8)}"
        scope.launch {
            runReactivePipeline(traceId, kind = "interaction", source = source, promptText = eventTag, visibleInput = visibleLabel)
        }
        return traceId
    }

    private suspend fun runReactivePipeline(
        traceId: String,
        kind: String,
        source: String,
        promptText: String,
        visibleInput: String
    ) {
        val startedAt = System.currentTimeMillis()
        val spans = ArrayList<TraceSpanDto>()
        val toolLogs = ArrayList<ToolCallLogDto>()
        val badges = ArrayList<ToolBadgeDto>()
        var suggestedMood: String? = null
        var quickReplies: List<String> = emptyList()
        var promptTokens = 0
        var completionTokens = 0
        var reasoningAll = StringBuilder()
        var errorMsg: String? = null

        val settings = repo.resolveEffectiveSettings()
        val persona = repo.getPersona()
        val startAffect = AffectEngine.applyHomeostasis(repo.getAffect(), persona.presetKey, startedAt)
        repo.saveAffect(startAffect)
        val room = repo.getRoom()
        val coreMemory = repo.getCoreMemory()

        fun offset() = System.currentTimeMillis() - startedAt
        fun emitStatus(phase: String, detail: String, toolName: String? = null) {
            AgentEventBus.emit("agent_status", mapOf(
                "traceId" to traceId, "phase" to phase, "detail" to detail, "toolName" to toolName
            ))
        }

        val typingDetail = "${persona.name}正在打字…"
        // 1. Perception
        val pStart = offset()
        emitStatus("perceiving", typingDetail)
        val (fgPkg, fgMin) = runCatching { readForegroundApp() }.getOrDefault("" to 0)
        val fgLabel = if (settings.enableUsageStats && fgPkg.isNotBlank()) "${Catalog.appLabel(fgPkg)}（${fgMin}m）" else "未开启/仅本地隐私模式"
        spans.add(TraceSpanDto("Perception", "perception", pStart, (offset() - pStart).coerceAtLeast(2), detail = "source=$source · $fgLabel"))

        // 2. Hybrid Retrieval (with SQL-layer secret exclusion)
        val rStart = offset()
        emitStatus("retrieving", typingDetail)
        val searchRes = repo.searchMemories(
            query = visibleInput,
            currentValence = startAffect.valence,
            includeSecrets = false,
            includeInactive = true,
            limit = 6,
            bumpAccess = true,
            nowMs = startedAt
        )
        val openLoops = repo.getOpenLoops(includeResolved = false)
        spans.add(TraceSpanDto(
            "Hybrid RAG (FTS4+Cosine)", "retrieval", rStart, (offset() - rStart).coerceAtLeast(3),
            detail = "命中 ${searchRes.hits.size} 条 · 隔离私密 ${searchRes.excludedSecretsCount} 条"
        ))

        // 3. Context Assembly
        val cStart = offset()
        val assembled = ContextAssembler.assemble(
            persona = persona,
            affect = startAffect,
            room = room,
            coreMemory = coreMemory,
            retrieved = searchRes.hits,
            openLoops = openLoops,
            source = source,
            foregroundAppLabel = fgLabel,
            excludedSecretsCount = searchRes.excludedSecretsCount,
            nowMs = startedAt
        )
        spans.add(TraceSpanDto("Context Assembly", "perception", cStart, (offset() - cStart).coerceAtLeast(2), detail = "~${assembled.totalApproxTokens} tokens"))

        // Build conversation array
        val messages = JSONArray()
        messages.put(JSONObject().put("role", "system").put("content", assembled.systemPrompt))
        val history = repo.getRecentMessages(10)
        for (m in history) {
            if (kind == "turn" && m.role == "user" && m.content == promptText && m == history.lastOrNull()) continue
            messages.put(JSONObject().put("role", m.role).put("content", m.content))
        }
        messages.put(JSONObject().put("role", "user").put("content", promptText))

        val toolsSchema = toolRegistry.buildOpenAiToolsSchema()
        var provider = chooseProvider(settings)
        var modelUsed = if (provider.name == "deepseek") settings.model else "mochi-demo-pipeline"
        var finalReply: String? = null
        val prevToolResults = ArrayList<Pair<String, String>>()

        // 4. Bounded ReAct Tool Loop (max 4 rounds)
        for (round in 0 until 4) {
            val lStart = offset()
            emitStatus("thinking", typingDetail)
            val req = LlmRequest(
                messages = messages,
                tools = if (round < 3) toolsSchema else null,
                temperature = if (persona.presetKey == "tsundere") 0.86 else 0.76,
                maxTokens = if (source == "overlay") 180 else 420,
                turnHint = LlmTurnHint(promptText, source, round, persona, prevToolResults),
                onTokenDelta = { delta, full ->
                    AgentEventBus.emit("agent_token", mapOf("traceId" to traceId, "delta" to delta, "full" to full))
                }
            )
            val resp = try {
                provider.complete(req, settings)
            } catch (e: Exception) {
                val err = e.message ?: "LLM 调用失败"
                errorMsg = err
                spans.add(TraceSpanDto("LLM Round ${round + 1}", "llm", lStart, (offset() - lStart).coerceAtLeast(10), status = "error", detail = err))
                // Graceful fallback to offline demo pipeline so UI never deadlocks
                if (provider.name == "deepseek") {
                    AgentEventBus.toast("DeepSeek 调用失败，已自动回退演示管道：${err.take(60)}", "warn")
                    provider = demo
                    demo.complete(req, settings)
                } else {
                    throw e
                }
            }

            modelUsed = resp.modelName
            promptTokens += resp.promptTokens
            completionTokens += resp.completionTokens
            if (!resp.reasoningContent.isNullOrBlank()) {
                if (reasoningAll.isNotEmpty()) reasoningAll.append("\n")
                reasoningAll.append(resp.reasoningContent.trim())
            }
            spans.add(TraceSpanDto(
                "LLM Round ${round + 1} (${resp.providerName})", "llm", lStart, (offset() - lStart).coerceAtLeast(8),
                detail = if (resp.toolCalls.isNotEmpty()) "输出 ${resp.toolCalls.size} 个 ToolCall" else "finish=${resp.finishReason} · ${resp.completionTokens} tok"
            ))

            if (resp.toolCalls.isEmpty()) {
                finalReply = resp.content?.trim()
                break
            }

            // Append assistant tool-call message
            val tcJsonArr = JSONArray()
            for (tc in resp.toolCalls) {
                tcJsonArr.put(JSONObject()
                    .put("id", tc.id)
                    .put("type", "function")
                    .put("function", JSONObject().put("name", tc.name).put("arguments", tc.argumentsJson)))
            }
            val assistantMsgObj = JSONObject().put("role", "assistant").put("content", resp.content ?: "").put("tool_calls", tcJsonArr)
            messages.put(assistantMsgObj)

            // Execute each tool call with self-healing error feedback
            for (tc in resp.toolCalls) {
                val tStart = offset()
                emitStatus("tool_calling", typingDetail, tc.name)
                val exec = toolRegistry.execute(tc.name, tc.argumentsJson, repo.getAffect(), persona)
                val dur = (offset() - tStart).coerceAtLeast(2)
                toolLogs.add(ToolCallLogDto(tc.id, tc.name, tc.argumentsJson, exec.resultJson, exec.ok, dur))
                spans.add(TraceSpanDto("Tool: ${tc.name}", "tool", tStart, dur, status = if (exec.ok) "ok" else "warn", detail = exec.badge?.summary ?: exec.resultJson.take(60)))
                exec.badge?.let { badges.add(it) }
                if (exec.suggestedMood != null) suggestedMood = exec.suggestedMood
                if (!exec.quickReplies.isNullOrEmpty()) quickReplies = exec.quickReplies
                prevToolResults.add(tc.name to exec.resultJson)

                messages.put(JSONObject()
                    .put("role", "tool")
                    .put("tool_call_id", tc.id)
                    .put("content", exec.resultJson))
            }
        }

        val replyText = finalReply?.takeIf { it.isNotBlank() } ?: "嗯嗯，我听见啦～"
        emitStatus("responding", typingDetail)

        val endAffect = repo.getAffect()
        val finalMood = suggestedMood ?: endAffect.mood
        val totalDelta = AffectDeltaDto(
            valenceDelta = MemoryMath.round3(endAffect.valence - startAffect.valence),
            arousalDelta = MemoryMath.round3(endAffect.arousal - startAffect.arousal),
            affinityDelta = MemoryMath.round3(endAffect.affinity - startAffect.affinity),
            energyDelta = MemoryMath.round3(endAffect.energy - startAffect.energy),
            hungerDelta = MemoryMath.round3(endAffect.hunger - startAffect.hunger),
            fromMood = startAffect.mood,
            toMood = finalMood,
            reason = endAffect.lastReason
        )

        val assistantMsg = MessageDto(
            id = "msg_${UUID.randomUUID().toString().take(8)}",
            role = "assistant",
            content = replyText,
            source = source,
            mood = finalMood,
            traceId = traceId,
            badges = badges,
            quickReplies = quickReplies,
            createdAt = System.currentTimeMillis()
        )
        repo.addMessage(assistantMsg)
        AgentEventBus.emit("message_added", mapOf("message" to assistantMsg))

        val trace = TraceDto(
            id = traceId,
            kind = kind,
            source = source,
            userInput = visibleInput,
            assistantOutput = replyText,
            provider = provider.name,
            model = modelUsed,
            startedAt = startedAt,
            durationMs = (System.currentTimeMillis() - startedAt).coerceAtLeast(12),
            promptTokens = promptTokens,
            completionTokens = completionTokens,
            reasoningContent = reasoningAll.toString().takeIf { it.isNotBlank() },
            spans = spans,
            retrievedMemories = searchRes.hits,
            toolCalls = toolLogs,
            affectDelta = totalDelta,
            promptSections = assembled.sections,
            promptSnapshot = assembled.systemPrompt,
            error = errorMsg
        )
        repo.saveTrace(trace)
        AgentEventBus.emit("trace_updated", mapOf("trace" to trace))
        emitStatus("idle", "待命中")

        // 5. System 2: Non-blocking background Memory Consolidation (only for user chat turns without explicit save)
        if (kind == "turn" && settings.enableConsolidation && toolLogs.none { it.name == "save_memory" || it.name == "track_open_loop" }) {
            launchAsyncConsolidation(promptText, replyText, settings, traceId)
        }
    }

    private fun launchAsyncConsolidation(userText: String, assistantText: String, settings: SettingsDto, parentTraceId: String) {
        if (userText.length < 10) return
        scope.launch {
            val started = System.currentTimeMillis()
            // Heuristic gate before invoking LLM so trivial chitchat wastes zero tokens
            val worthChecking = listOf("喜欢", "讨厌", "习惯", "最爱", "过敏", "忌口", "戒掉", "改喝", "打算", "计划", "下周", "明天", "害怕", "梦想", "生日", "住在", "工作").any { it in userText }
            if (!worthChecking) return@launch

            val provider = chooseProvider(settings)
            var note = "未发现新增长期记忆"
            var status = "skipped"
            if (provider.name == "deepseek" && !settings.model.contains("reasoner", true)) {
                runCatching {
                    val sys = """
                        你是后台记忆巩固器（System 2）。分析下面一轮对话，仅当用户明确透露了值得长期记住的新偏好/事实/重要事件时，返回 JSON：
                        {"save":true,"type":"semantic或episodic","content":"一句话精炼客观描述","importance":0.75,"tags":["标签"]}
                        否则返回 {"save":false}。只输出纯 JSON。
                    """.trimIndent()
                    val msgs = JSONArray()
                        .put(JSONObject().put("role", "system").put("content", sys))
                        .put(JSONObject().put("role", "user").put("content", "用户：$userText\n伴侣：$assistantText"))
                    val res = deepSeek.complete(LlmRequest(msgs, null, temperature = 0.1, maxTokens = 140), settings)
                    val raw = res.content?.trim()?.removePrefix("```json")?.removePrefix("```")?.removeSuffix("```")?.trim() ?: "{}"
                    val obj = JSONObject(raw)
                    if (obj.optBoolean("save", false)) {
                        val content = obj.optString("content", "").trim()
                        val type = obj.optString("type", "semantic").takeIf { it in setOf("semantic", "episodic") } ?: "semantic"
                        if (content.length >= 4) {
                            val outcome = repo.saveMemorySmart(type, content, importance = obj.optDouble("importance", 0.72))
                            note = "后台巩固(${outcome.status})：$content"
                            status = "ok"
                            AgentEventBus.emit("memory_updated", mapOf("memories" to repo.getAllPublicMemories(), "openLoops" to repo.getOpenLoops()))
                        }
                    }
                }
            } else {
                val outcome = repo.saveMemorySmart("semantic", "用户提到：${userText.take(42)}", importance = 0.68, tags = listOf("后台巩固"))
                note = "后台巩固(${outcome.status})：${outcome.memory.content}"
                status = "ok"
                AgentEventBus.emit("memory_updated", mapOf("memories" to repo.getAllPublicMemories(), "openLoops" to repo.getOpenLoops()))
            }

            if (status == "ok") {
                val trace = TraceDto(
                    id = "tr_${UUID.randomUUID().toString().take(8)}",
                    kind = "consolidation",
                    source = "system",
                    userInput = "异步巩固 ← $parentTraceId",
                    assistantOutput = note,
                    provider = provider.name,
                    model = if (provider.name == "deepseek") settings.model else "mochi-demo-pipeline",
                    startedAt = started,
                    durationMs = (System.currentTimeMillis() - started).coerceAtLeast(8),
                    spans = listOf(TraceSpanDto("System-2 Consolidation", "consolidation", 0, (System.currentTimeMillis() - started).coerceAtLeast(8), status, note))
                )
                repo.saveTrace(trace)
                AgentEventBus.emit("trace_updated", mapOf("trace" to trace))
            }
        }
    }

    fun evaluateProactive(sim: SimulationRequest): Pair<Boolean, ProactiveEvalDto?> {
        if (sim.delaySeconds > 0) {
            scheduledProactiveJob?.cancel()
            val label = sim.label ?: "延迟主动关心"
            AgentEventBus.emit("proactive_scheduled", mapOf("delaySeconds" to sim.delaySeconds, "label" to label))
            scheduledProactiveJob = scope.launch {
                delay(sim.delaySeconds * 1000L)
                evaluateProactiveImmediate(sim.copy(delaySeconds = 0))
            }
            return true to null
        }
        val eval = runBlocking { evaluateProactiveImmediate(sim) }
        return false to eval
    }

    private suspend fun evaluateProactiveImmediate(sim: SimulationRequest): ProactiveEvalDto {
        val now = System.currentTimeMillis()
        val settings = repo.resolveEffectiveSettings()
        val (streak, lastAt, _) = repo.getProactiveMeta()
        val (fgPkg, fgMin) = runCatching { readForegroundApp() }.getOrDefault("" to 0)
        val lastUserMsg = repo.getRecentMessages(15).lastOrNull { it.role == "user" }?.createdAt ?: (now - 60 * 60_000L)
        val affect = repo.getAffect()
        val loops = repo.getOpenLoops(includeResolved = false)

        var eval = ProactiveEngine.evaluate(
            openLoops = loops,
            affect = affect,
            settings = settings,
            ignoredStreak = streak,
            lastTriggeredAt = lastAt,
            lastUserMessageAt = lastUserMsg,
            foregroundAppPkg = fgPkg,
            foregroundAppMinutes = fgMin,
            sim = sim,
            nowMs = now
        )

        var deliveredMsg: MessageDto? = null
        if (eval.triggered) {
            val persona = repo.getPersona()
            val loopText = eval.targetLoopSummary ?: "好久没见，问问今天过得怎么样"
            val promptTag = "[EVENT:PROACTIVE] LOOP=$loopText | CTX=${eval.simulatedContext ?: "常规心跳"}"
            val provider = chooseProvider(settings)
            val generated = try {
                val assembled = ContextAssembler.assemble(persona, affect, repo.getRoom(), repo.getCoreMemory(), emptyList(), loops, "proactive", Catalog.appLabel(sim.simulatedApp ?: fgPkg), repo.getSecretCount(), now)
                val msgs = JSONArray()
                    .put(JSONObject().put("role", "system").put("content", assembled.systemPrompt))
                    .put(JSONObject().put("role", "user").put("content", promptTag))
                val res = provider.complete(LlmRequest(msgs, null, temperature = 0.85, maxTokens = 120, turnHint = LlmTurnHint(promptTag, "proactive", 1, persona)), settings)
                res.content?.trim()?.takeIf { it.isNotBlank() }
            } catch (_: Exception) {
                null
            } ?: demo.complete(LlmRequest(JSONArray(), null, turnHint = LlmTurnHint(promptTag, "proactive", 1, persona)), settings).content!!

            eval = eval.copy(generatedText = generated)
            repo.setLastProactiveAt(now)
            val msg = MessageDto(
                id = "msg_${UUID.randomUUID().toString().take(8)}",
                role = "assistant",
                content = generated,
                source = "proactive",
                mood = if (persona.presetKey == "tsundere") "sassy" else "idle",
                badges = listOf(ToolBadgeDto("proactive_engine", "主动关心", "score=${eval.score} · ${eval.deliveryMode}")),
                quickReplies = listOf("正想跟你说呢", "忙完这阵就去", "谢谢你记着呀"),
                createdAt = System.currentTimeMillis()
            )
            repo.addMessage(msg)
            AgentEventBus.emit("message_added", mapOf("message" to msg))
            deliveredMsg = msg
            onProactiveDeliver(eval, msg)
        }

        repo.saveProactiveEval(eval)
        val trace = TraceDto(
            id = "tr_${UUID.randomUUID().toString().take(8)}",
            kind = "proactive",
            source = "system",
            userInput = sim.label ?: "后台心跳评估",
            assistantOutput = eval.generatedText ?: eval.reason,
            provider = "engine",
            model = "proactive-utility-v1",
            startedAt = now,
            durationMs = (System.currentTimeMillis() - now).coerceAtLeast(4),
            spans = listOf(TraceSpanDto("Proactive Gatekeeper", "proactive", 0, (System.currentTimeMillis() - now).coerceAtLeast(4), if (eval.triggered) "ok" else "skipped", eval.reason)),
            proactiveEval = eval
        )
        repo.saveTrace(trace)
        AgentEventBus.emit("trace_updated", mapOf("trace" to trace))
        AgentEventBus.emit("proactive_fired", mapOf("eval" to eval, "message" to deliveredMsg))
        return eval
    }

    fun runSoulReSync(incoming: PersonaDto) {
        scope.launch {
            val started = System.currentTimeMillis()
            AgentEventBus.emit("sync_progress", mapOf("step" to 1, "done" to false))
            delay(420)
            AgentEventBus.emit("sync_progress", mapOf("step" to 2, "done" to false))

            val settings = repo.resolveEffectiveSettings()
            val provider = chooseProvider(settings)
            val compiled = if (provider.name == "deepseek" && !settings.model.contains("reasoner", true)) {
                runCatching {
                    val msgs = JSONArray()
                        .put(JSONObject().put("role", "system").put("content", "你是人设编译器。把用户的自由性格描述编译为 4 条精炼可执行的行为策略（【语气】【冲突/调侃】【长度】【记忆】），总计不超过 180 字。"))
                        .put(JSONObject().put("role", "user").put("content", "名字：${incoming.name}\n称呼用户：${incoming.userNickname}\n性格：${incoming.personality}\n背景：${incoming.backstory}\n风格：${incoming.speechStyle}"))
                    deepSeek.complete(LlmRequest(msgs, null, temperature = 0.4, maxTokens = 260), settings).content?.trim()
                }.getOrNull()
            } else {
                delay(420)
                null
            } ?: ContextAssembler.compilePersonaLocally(incoming)

            val saved = incoming.copy(compiledPolicy = compiled, updatedAt = System.currentTimeMillis())
            repo.savePersona(saved)
            AgentEventBus.emit("sync_progress", mapOf("step" to 3, "done" to false))
            delay(360)

            val trace = TraceDto(
                id = "tr_${UUID.randomUUID().toString().take(8)}",
                kind = "soul_sync",
                source = "room",
                userInput = "AI Soul Re-Sync · ${saved.name} (${saved.presetKey})",
                assistantOutput = compiled,
                provider = provider.name,
                model = if (provider.name == "deepseek") settings.model else "local-policy-compiler",
                startedAt = started,
                durationMs = System.currentTimeMillis() - started,
                spans = listOf(TraceSpanDto("Persona Policy Compile", "llm", 0, System.currentTimeMillis() - started, "ok", "已编译并同步至小屋与悬浮窗"))
            )
            repo.saveTrace(trace)
            AgentEventBus.emit("trace_updated", mapOf("trace" to trace))
            AgentEventBus.emit("sync_progress", mapOf("step" to 3, "done" to true, "persona" to saved))
        }
    }

    fun generateSecretReply(@Suppress("UNUSED_PARAMETER") content: String): String {
        val persona = repo.getPersona()
        return when (persona.presetKey) {
            "tsundere" -> "嘘，别吵。${persona.userNickname}的这个秘密我锁进最底层保险箱了，连普通记忆检索都查不到。绝不会告诉第二个人。"
            else -> "嘘，${persona.userNickname}的这个心事我已经锁进树洞最深处啦。它在数据库里是完全隔离的，绝不会在桌面气泡里漏嘴，也不会告诉第二个人。"
        }
    }

    fun testDeepSeekConnection() {
        scope.launch {
            val settings = repo.resolveEffectiveSettings()
            if (settings.apiKey.isBlank()) {
                AgentEventBus.emit("connection_test", mapOf("ok" to false, "latencyMs" to 0, "message" to "请先填入 API Key", "model" to settings.model))
                return@launch
            }
            val t0 = System.currentTimeMillis()
            val (ok, msg) = deepSeek.ping(settings)
            val ms = (System.currentTimeMillis() - t0).toInt()
            AgentEventBus.emit("connection_test", mapOf("ok" to ok, "latencyMs" to ms, "message" to msg, "model" to settings.model))
        }
    }
}
