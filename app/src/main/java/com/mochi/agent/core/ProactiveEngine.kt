package com.mochi.agent.core

import com.mochi.agent.model.*
import java.util.Calendar
import java.util.UUID
import kotlin.math.min
import kotlin.math.pow

/**
 * Pure Proactive Utility & Restraint Decision Engine.
 *
 *   TriggerScore = 0.40 * Urgency(open_loop)
 *                + 0.30 * ContextFit(time, foreground_app, idle)
 *                + 0.20 * EmotionalNeed(affect, open_loop_valence)
 *                - 0.35 * InterruptionCost(cooldown, quiet_hours, ignored_streak)
 *
 * Designed explicitly to avoid spammy timer-based companion notifications:
 * every heartbeat—including SUPPRESSED ones—produces an auditable factor breakdown.
 */
object ProactiveEngine {
    const val W_URGENCY = 0.40
    const val W_CONTEXT = 0.30
    const val W_EMOTION = 0.20
    const val W_COST = -0.35

    private val LEISURE_APPS = setOf(
        "com.xingin.xhs", "com.ss.android.ugc.aweme", "tv.danmaku.bili", "com.zhihu.android"
    )
    private val WORK_APPS = setOf(
        "com.alibaba.android.rimet", "com.ss.android.lark"
    )

    fun effectiveCooldownMinutes(baseMin: Int, ignoredStreak: Int): Int {
        val factor = 1.65.pow(ignoredStreak.coerceIn(0, 5).toDouble())
        return (baseMin.coerceAtLeast(5) * factor).toInt().coerceAtMost(360)
    }

    fun isQuietHour(hour: Int, start: Int, end: Int): Boolean {
        return if (start == end) false
        else if (start < end) hour in start until end
        else hour >= start || hour < end
    }

    fun evaluate(
        openLoops: List<MemoryDto>,
        affect: AffectDto,
        settings: SettingsDto,
        ignoredStreak: Int,
        lastTriggeredAt: Long,
        lastUserMessageAt: Long,
        foregroundAppPkg: String,
        foregroundAppMinutes: Int,
        sim: SimulationRequest = SimulationRequest(),
        nowMs: Long = System.currentTimeMillis()
    ): ProactiveEvalDto {
        val cal = Calendar.getInstance().apply { timeInMillis = nowMs }
        val hour = sim.overrideHour ?: cal.get(Calendar.HOUR_OF_DAY)
        val minute = sim.overrideMinute ?: cal.get(Calendar.MINUTE)
        val pkg = sim.simulatedApp ?: foregroundAppPkg
        val appMin = sim.simulatedAppMinutes ?: foregroundAppMinutes
        val idleMin = sim.simulatedIdleMinutes ?: ((nowMs - lastUserMessageAt) / 60_000.0).coerceAtLeast(0.0).toInt()

        val activeLoops = openLoops.filter { it.status == "active" }
        val bestLoop = activeLoops.maxByOrNull { loop ->
            val dueBoost = if (loop.dueAt != null && loop.dueAt <= nowMs) 0.22 else 0.0
            val sleepBoost = if ((hour >= 23 || hour < 3) && loop.topicKey == "sleep_health") 0.25 else 0.0
            val dessertBoost = if (pkg == "com.xingin.xhs" && loop.topicKey == "dessert_plan") 0.22 else 0.0
            loop.urgency + dueBoost + sleepBoost + dessertBoost
        }

        // 1. Urgency
        val (urgencyRaw, urgencyNote) = if (bestLoop == null) {
            0.22 to "当前无未闭环事项，仅保留基础轻问候倾向"
        } else {
            val overdue = bestLoop.dueAt != null && bestLoop.dueAt <= nowMs
            val v = (bestLoop.urgency + if (overdue) 0.18 else 0.0).coerceIn(0.1, 1.0)
            v to "命中「${bestLoop.content.take(18)}…」${if (overdue) "（已到建议跟进时段）" else ""}"
        }

        // 2. ContextFit
        var ctx = 0.35
        val ctxNotes = ArrayList<String>()
        if (idleMin >= 45) {
            ctx += 0.28
            ctxNotes.add("距上次互动 ${idleMin}m")
        } else if (idleMin >= 15) {
            ctx += 0.12
            ctxNotes.add("短暂空闲 ${idleMin}m")
        } else {
            ctxNotes.add("刚聊过 ${idleMin}m")
        }
        if (pkg in LEISURE_APPS) {
            val leisureBonus = if (appMin >= 15) 0.34 else 0.20
            ctx += leisureBonus
            ctxNotes.add("正在刷 ${Catalog.appLabel(pkg)} ${appMin}m（易打扰度低）")
        } else if (pkg in WORK_APPS) {
            ctx -= 0.18
            ctxNotes.add("正在使用办公应用 ${Catalog.appLabel(pkg)}")
        }
        if (hour in 21..23 || hour == 0) {
            ctx += 0.16
            ctxNotes.add("夜间放松时段 %02d:%02d".format(hour, minute))
        }
        val contextRaw = ctx.coerceIn(0.0, 1.0)

        // 3. EmotionalNeed
        val loopNeg = if (bestLoop != null && bestLoop.valence < -0.2) 0.38 else 0.10
        val hungerNeed = if (affect.hunger < 40.0) 0.22 else 0.0
        val lowValence = if (affect.valence < 0.0) 0.24 else 0.08
        val emotionRaw = (0.30 + loopNeg + hungerNeed + lowValence).coerceIn(0.0, 1.0)
        val emotionNote = when {
            loopNeg > 0.2 -> "存在偏负向吐槽/困扰待安抚"
            hungerNeed > 0 -> "麻薯有点饿了（${affect.hunger.toInt()}）"
            else -> "日常维系情感连接"
        }

        // 4. InterruptionCost (cooldown + quiet hours + exponential ignored_streak backoff)
        val effCooldown = effectiveCooldownMinutes(settings.proactiveCooldownMin, ignoredStreak)
        val sinceLastMin = if (lastTriggeredAt == 0L) 9999L else (nowMs - lastTriggeredAt) / 60_000L
        var cost = 0.0
        val costNotes = ArrayList<String>()
        if (!sim.ignoreCooldown && sinceLastMin < effCooldown) {
            val ratio = 1.0 - (sinceLastMin.toDouble() / effCooldown.toDouble())
            cost += 0.55 + 0.35 * ratio
            costNotes.add("冷却中（${sinceLastMin}/${effCooldown}m）")
        }
        val inQuiet = !sim.ignoreQuietHours && isQuietHour(hour, settings.quietStartHour, settings.quietEndHour)
        if (inQuiet) {
            cost += 0.72
            costNotes.add("处于免打扰时段 ${settings.quietStartHour}:00-${settings.quietEndHour}:00")
        }
        if (ignoredStreak > 0) {
            val penalty = min(0.85, ignoredStreak * 0.26)
            cost += penalty
            costNotes.add("连续未回复 ${ignoredStreak} 次（退避惩罚）")
        }
        if (pkg in WORK_APPS) {
            cost += 0.25
            costNotes.add("工作专注保护")
        }
        val costRaw = cost.coerceIn(0.0, 1.4)
        val costSummary = if (costNotes.isEmpty()) "无冷却/免打扰冲突" else costNotes.joinToString("；")

        val cUrg = MemoryMath.round3(W_URGENCY * urgencyRaw)
        val cCtx = MemoryMath.round3(W_CONTEXT * contextRaw)
        val cEmo = MemoryMath.round3(W_EMOTION * emotionRaw)
        val cCost = MemoryMath.round3(W_COST * costRaw)
        val score = MemoryMath.round3((cUrg + cCtx + cEmo + cCost).coerceIn(-0.6, 1.2))
        val threshold = settings.proactiveThreshold

        val deliveryMode = when {
            score < threshold -> "SUPPRESSED"
            score >= threshold + 0.22 -> "BUBBLE_SOFT"
            score >= threshold + 0.08 -> "BUBBLE_SOFT"
            else -> "PEEK_SILENT"
        }
        val triggered = deliveryMode != "SUPPRESSED"
        val reason = if (triggered) {
            "综合效用 $score ≥ 阈值 ${threshold}，采用 $deliveryMode 轻触达"
        } else {
            "综合效用 $score < 阈值 ${threshold}，主动克制不打扰（${costSummary}）"
        }

        val simTag = buildList {
            if (sim.overrideHour != null) add("时间=%02d:%02d".format(hour, minute))
            if (!sim.simulatedApp.isNullOrBlank()) add("应用=${Catalog.appLabel(pkg)}(${appMin}m)")
            if (sim.simulatedIdleMinutes != null) add("空闲=${idleMin}m")
            if (sim.label != null) add(sim.label)
        }.joinToString(" · ").ifBlank { null }

        return ProactiveEvalDto(
            id = "pev_${UUID.randomUUID().toString().take(8)}",
            timestamp = nowMs,
            triggered = triggered,
            deliveryMode = deliveryMode,
            score = score,
            threshold = threshold,
            reason = reason,
            targetLoopId = bestLoop?.id,
            targetLoopSummary = bestLoop?.content,
            simulatedContext = simTag,
            factors = listOf(
                ProactiveFactorDto("Urgency", W_URGENCY, MemoryMath.round3(urgencyRaw), cUrg, urgencyNote),
                ProactiveFactorDto("ContextFit", W_CONTEXT, MemoryMath.round3(contextRaw), cCtx, ctxNotes.joinToString("；")),
                ProactiveFactorDto("EmotionalNeed", W_EMOTION, MemoryMath.round3(emotionRaw), cEmo, emotionNote),
                ProactiveFactorDto("InterruptionCost", W_COST, MemoryMath.round3(costRaw), cCost, costSummary)
            )
        )
    }
}
