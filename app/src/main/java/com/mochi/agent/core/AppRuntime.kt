package com.mochi.agent.core

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.mochi.agent.model.*
import kotlinx.coroutines.*
import org.json.JSONObject
import java.util.UUID

/**
 * Single-source-of-truth process-wide runtime shared by MainActivity WebView
 * AND the background PetOverlayService so both surfaces stay 100% synchronized.
 */
class AppRuntime private constructor(val appContext: Context) {
    val repo = MemoryRepository(appContext)
    val perceptor = UsageStatsPerceptor(appContext)
    private val deepSeek = DeepSeekProvider()
    private val demo = ScriptedDemoProvider()
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var timerJob: Job? = null

    @Volatile
    var overlayState: OverlayStateDto = OverlayStateDto(running = false, mode = "active")
        private set

    @Volatile
    var proactiveDeliveryHook: ((ProactiveEvalDto, MessageDto) -> Unit)? = null

    val toolRegistry: ToolRegistry = ToolRegistry(repo) { action, activity, minutes ->
        controlTimer(action, activity, minutes)
    }

    val orchestrator: CognitiveOrchestrator = CognitiveOrchestrator(
        repo = repo,
        toolRegistry = toolRegistry,
        deepSeek = deepSeek,
        demo = demo,
        readForegroundApp = {
            if (!repo.getSettings().enableUsageStats) return@CognitiveOrchestrator "" to 0
            val pair = perceptor.readCurrentForegroundApp()
            if (pair.first.isNotBlank()) repo.setLastForegroundApp(pair.first, Catalog.appLabel(pair.first))
            pair
        },
        onProactiveDeliver = { eval, msg ->
            proactiveDeliveryHook?.invoke(eval, msg)
        }
    )

    fun updateOverlayState(running: Boolean, mode: String = overlayState.mode) {
        overlayState = OverlayStateDto(running, mode)
        AgentEventBus.emit("overlay_updated", mapOf("running" to running, "mode" to mode))
    }

    fun getPermissions(): PermissionsDto {
        val overlay = Settings.canDrawOverlays(appContext)
        val notif = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(appContext, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        } else true
        val usage = perceptor.hasPermission()
        return PermissionsDto(overlay, notif, usage)
    }

    fun getProactiveStatus(): ProactiveStatusDto {
        val settings = repo.getSettings()
        val (streak, lastAt, fg) = repo.getProactiveMeta()
        return ProactiveStatusDto(
            ignoredStreak = streak,
            lastTriggeredAt = lastAt,
            effectiveCooldownMin = ProactiveEngine.effectiveCooldownMinutes(settings.proactiveCooldownMin, streak),
            lastForegroundApp = fg.first,
            lastForegroundLabel = if (settings.enableUsageStats) fg.second else "未开启（隐私保护）",
            threshold = settings.proactiveThreshold,
            recentEvals = repo.getProactiveEvals(12)
        )
    }

    fun buildSnapshot(): AppSnapshotDto {
        val settings = repo.getSettings()
        return AppSnapshotDto(
            isNativeAndroid = true,
            onboarded = repo.isOnboarded(),
            hasCustomPin = repo.hasCustomPin(),
            persona = repo.getPersona(),
            affect = repo.getAffect(),
            room = repo.getRoom(),
            coreMemory = repo.getCoreMemory(),
            messages = repo.getRecentMessages(50),
            memories = repo.getAllPublicMemories(120),
            openLoops = repo.getOpenLoops(includeResolved = true),
            journal = repo.getJournal(25),
            traces = repo.getTraces(30),
            settings = settings.copy(hasApiKey = settings.apiKey.isNotBlank()),
            proactiveStatus = getProactiveStatus(),
            overlayState = overlayState,
            permissions = getPermissions(),
            secretCount = repo.getSecretCount()
        )
    }

    fun controlTimer(action: String, activity: String, minutes: Int): TimerDto {
        val room = repo.getRoom()
        val cur = room.timer
        val next = when (action) {
            "start" -> {
                val secs = minutes.coerceIn(1, 180) * 60
                TimerDto(true, false, activity, Catalog.activityLabel(activity), secs, secs, System.currentTimeMillis())
            }
            "pause" -> cur.copy(paused = true)
            "resume" -> cur.copy(paused = false)
            else -> TimerDto(false, false, cur.activity, cur.label, 1500, 1500, 0L)
        }
        val pill = if (next.active && !next.paused) next.label else Catalog.themeById(room.theme)?.statusPill ?: "窗边等晚霞"
        val updatedRoom = room.copy(timer = next, statusPill = pill)
        repo.saveRoom(updatedRoom)
        AgentEventBus.emit("room_updated", mapOf("room" to updatedRoom))
        AgentEventBus.emit("timer_tick", mapOf("timer" to next))

        timerJob?.cancel()
        if (next.active && !next.paused) {
            timerJob = scope.launch {
                while (isActive) {
                    delay(1000L)
                    val r = repo.getRoom()
                    val t = r.timer
                    if (!t.active || t.paused) break
                    val rem = t.remainingSeconds - 1
                    if (rem <= 0) {
                        val done = t.copy(active = false, paused = false, remainingSeconds = 0)
                        val doneRoom = r.copy(timer = done, statusPill = Catalog.themeById(r.theme)?.statusPill ?: "窗边等晚霞")
                        repo.saveRoom(doneRoom)
                        AgentEventBus.emit("room_updated", mapOf("room" to doneRoom))
                        AgentEventBus.emit("timer_tick", mapOf("timer" to done))
                        val msg = MessageDto(
                            id = "msg_${UUID.randomUUID().toString().take(8)}",
                            role = "assistant",
                            content = "${t.label}时间到啦！辛苦${repo.getPersona().userNickname}，起来伸个懒腰喝口水吧～",
                            source = if (overlayState.running) "overlay" else "room",
                            mood = "happy",
                            createdAt = System.currentTimeMillis()
                        )
                        repo.addMessage(msg)
                        AgentEventBus.emit("message_added", mapOf("message" to msg))
                        break
                    } else {
                        val ticked = t.copy(remainingSeconds = rem)
                        repo.saveRoom(r.copy(timer = ticked))
                        AgentEventBus.emit("timer_tick", mapOf("timer" to ticked))
                    }
                }
            }
        }
        return next
    }

    fun handleInteraction(actionJson: String): JSONObject {
        val obj = runCatching { JSONObject(actionJson) }.getOrDefault(JSONObject())
        val type = obj.optString("type", "")
        val res = JSONObject().put("ok", true)
        when (type) {
            "poke" -> {
                val src = obj.optString("source", "room")
                val tid = orchestrator.handlePerceptionEvent("[EVENT:POKE]", "摸了摸麻薯的头", src)
                res.put("traceId", tid)
            }
            "feed" -> {
                val itemId = obj.optString("itemId", "honey_pancake")
                val food = Catalog.foodById(itemId) ?: return res.put("ok", false)
                val (updated, delta) = AffectEngine.applyShift(
                    repo.getAffect(), repo.getPersona().presetKey, null,
                    0.0, 0.0, hungerDelta = food.hungerGain, energyDelta = if (itemId == "bear_cookie") 6.0 else 2.0,
                    reason = "投喂 ${food.name}"
                )
                repo.saveAffect(updated)
                AgentEventBus.emit("affect_updated", mapOf("affect" to updated, "delta" to delta))
                val tid = orchestrator.handlePerceptionEvent("[EVENT:FEED:$itemId]", "投喂了${food.name}", "room")
                res.put("traceId", tid)
            }
            "gift" -> {
                val itemId = obj.optString("itemId", "teddy_bear")
                val gift = Catalog.giftById(itemId) ?: return res.put("ok", false)
                val room = repo.getRoom()
                val placed = if (itemId in room.placedGifts) room.placedGifts else room.placedGifts + itemId
                val updated = room.copy(placedGifts = placed)
                repo.saveRoom(updated)
                AgentEventBus.emit("room_updated", mapOf("room" to updated))
                val tid = orchestrator.handlePerceptionEvent("[EVENT:GIFT:${gift.name}]", "送出了礼物：${gift.name}", "room")
                res.put("traceId", tid)
            }
            "timer" -> {
                controlTimer(
                    obj.optString("action", "start"),
                    obj.optString("activity", "focus"),
                    obj.optInt("minutes", 25)
                )
            }
            "theme" -> {
                val theme = obj.optString("theme", "sunset")
                val meta = Catalog.themeById(theme) ?: return res.put("ok", false)
                val updated = repo.getRoom().copy(theme = meta.id, statusPill = meta.statusPill)
                repo.saveRoom(updated)
                AgentEventBus.emit("room_updated", mapOf("room" to updated))
            }
            "outfit" -> {
                val outfit = obj.optString("outfit", "classic_cream")
                val meta = Catalog.outfitById(outfit) ?: return res.put("ok", false)
                val updated = repo.getRoom().copy(outfit = meta.id)
                repo.saveRoom(updated)
                AgentEventBus.emit("room_updated", mapOf("room" to updated))
            }
            "resume_loop" -> {
                val loopId = obj.optString("loopId", "")
                val loop = repo.getMemoryById(loopId)
                if (loop != null) {
                    val prompt = "[EVENT:PROACTIVE] LOOP=${loop.content} | CTX=用户主动点击继续聊聊"
                    val tid = orchestrator.handlePerceptionEvent(prompt, "继续聊：${loop.content.take(20)}", "proactive")
                    res.put("traceId", tid)
                }
            }
            "resolve_loop" -> {
                val loopId = obj.optString("loopId", "")
                val outcome = obj.optString("outcome", "手动标记完成")
                repo.resolveOpenLoop(loopId, outcome)
                AgentEventBus.emit("memory_updated", mapOf("memories" to repo.getAllPublicMemories(), "openLoops" to repo.getOpenLoops()))
                AgentEventBus.toast("已闭环该事项", "success")
            }
            "delete_memory" -> {
                repo.deleteMemory(obj.optString("memoryId", ""))
                AgentEventBus.emit("memory_updated", mapOf("memories" to repo.getAllPublicMemories(), "openLoops" to repo.getOpenLoops()))
            }
            "edit_memory" -> {
                val memId = obj.optString("memoryId", "")
                val content = obj.optString("content", "").trim()
                if (memId.isNotEmpty() && content.isNotEmpty()) {
                    repo.updateMemoryContent(memId, content)
                    AgentEventBus.emit("memory_updated", mapOf("memories" to repo.getAllPublicMemories(), "openLoops" to repo.getOpenLoops()))
                }
            }
            "ask_nickname_if_skipped" -> {
                val msg = MessageDto(
                    id = "msg_${UUID.randomUUID().toString().take(8)}",
                    role = "assistant",
                    content = "对了，我还不知道该怎么称呼你呢？告诉我你的名字好不好～",
                    source = "room",
                    mood = "shy",
                    quickReplies = listOf("叫我小满", "叫我阿泽", "先叫朋友吧"),
                    createdAt = System.currentTimeMillis()
                )
                repo.addMessage(msg)
                AgentEventBus.emit("message_added", mapOf("message" to msg))
            }
            "reply_nickname" -> {
                val raw = obj.optString("rawInput", "").trim()
                if (raw.isNotEmpty()) {
                    val now = System.currentTimeMillis()
                    val userMsg = MessageDto(
                        id = "msg_${UUID.randomUUID().toString().take(8)}",
                        role = "user",
                        content = raw,
                        source = "room",
                        createdAt = now
                    )
                    repo.addMessage(userMsg)
                    AgentEventBus.emit("message_added", mapOf("message" to userMsg))

                    val extracted = raw
                        .replace(Regex("^(先叫我|先叫|你可以叫我|可以叫我|那就叫我|叫我|我叫|名字是|我是)"), "")
                        .replace(Regex("(吧|呀|啦|哦|喔|呢|[～~！!。.,，\\s])+$"), "")
                        .trim()
                        .take(12)
                    val keepFriend = extracted.isEmpty() || extracted == "朋友" || raw.contains("先叫朋友")
                    if (!keepFriend) {
                        val updatedPersona = repo.getPersona().copy(userNickname = extracted, updatedAt = now)
                        repo.savePersona(updatedPersona)
                    }
                    val replyMsg = MessageDto(
                        id = "msg_${UUID.randomUUID().toString().take(8)}",
                        role = "assistant",
                        content = if (keepFriend) "好呀，那你什么时候想换专属称呼，随时告诉我哦～"
                        else "记好啦，${extracted}！以后每天见面我就这么叫你咯～",
                        source = "room",
                        mood = "happy",
                        quickReplies = listOf("好开心呀", "摸摸头", "你在干嘛呀"),
                        createdAt = now + 10
                    )
                    repo.addMessage(replyMsg)
                    AgentEventBus.emit("snapshot", mapOf("data" to buildSnapshot()))
                }
            }
            "add_memory" -> {
                val mType = obj.optString("memoryType", "").ifBlank { obj.optString("memType", "episodic") }
                    .takeIf { it in setOf("episodic", "semantic", "milestone") } ?: "episodic"
                val content = obj.optString("content", "").trim()
                val imp = obj.optDouble("importance", 0.75)
                if (content.isNotEmpty()) {
                    val out = repo.saveMemorySmart(mType, content, importance = imp, tags = listOf("手动记录"))
                    AgentEventBus.emit("memory_updated", mapOf("memories" to repo.getAllPublicMemories(), "openLoops" to repo.getOpenLoops()))
                    AgentEventBus.toast(if (out.status == "superseded") "已自动覆盖同类旧记忆" else "已收录一条新回忆", "success")
                }
            }
        }
        return res
    }

    companion object {
        @Volatile
        private var instance: AppRuntime? = null

        fun get(context: Context): AppRuntime {
            return instance ?: synchronized(this) {
                instance ?: AppRuntime(context.applicationContext).also { instance = it }
            }
        }
    }
}
