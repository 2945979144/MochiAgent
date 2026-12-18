package com.mochi.agent.core

import com.mochi.agent.model.*
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class AssembledContext(
    val systemPrompt: String,
    val sections: List<PromptSectionDto>,
    val totalApproxTokens: Int
)

/**
 * Deterministic token-budgeted context assembler.
 * Separates identity, live perception (surface/time/app/timer), PAD affect state,
 * retrieved long-term memories (with scores), and active open loops into audited sections.
 */
object ContextAssembler {
    fun assemble(
        persona: PersonaDto,
        affect: AffectDto,
        room: RoomDto,
        coreMemory: CoreMemoryDto,
        retrieved: List<MemoryHitDto>,
        openLoops: List<MemoryDto>,
        source: String,
        foregroundAppLabel: String,
        excludedSecretsCount: Int,
        nowMs: Long = System.currentTimeMillis()
    ): AssembledContext {
        val timeStr = SimpleDateFormat("yyyy-MM-dd HH:mm (EEE)", Locale.CHINA).format(Date(nowMs))
        val surfaceRule = when (source) {
            "overlay" -> "当前交互界面：【手机桌面悬浮窗气泡】。回复必须极简灵动、有呼吸感，控制在 1-2 句（约 12-30 字），绝不写长段落。"
            "proactive" -> "当前交互界面：【后台主动关心提醒】。自然切入记挂的事，低打扰、不压迫，控制在 1-2 句（约 15-40 字）。"
            else -> "当前交互界面：【小屋聊天窗口】。回复要像真人朋友发短消息一样温暖口语化，总长度严格控制在 60 字以内（2-3 个短句），绝不写成小作文，禁止反复提及“晚霞”等场景词。必须调用 suggest_quick_replies 生成 2-3 个不超过 8 字的口语化简短回应（如“抱抱”“你在干嘛呀”“才没有”）。"
        }

        val identityText = buildString {
            appendLine("你是「${persona.name}」，用户对你的角色，你称呼用户为「${persona.userNickname}」。")
            appendLine("性格设定：${persona.personality}")
            appendLine("背景经历：${persona.backstory}")
            appendLine("表达风格：${persona.speechStyle}")
            appendLine("已编译行为策略：")
            appendLine(persona.compiledPolicy)
            appendLine("硬性边界：始终保持第一人称沉浸式陪伴感；严禁自称AI/语言模型/助手；绝不捏造不存在的共同经历。")
        }.trim()

        val timerNote = if (room.timer.active) {
            val mins = room.timer.remainingSeconds / 60
            val secs = room.timer.remainingSeconds % 60
            "${room.timer.label}（${if (room.timer.paused) "已暂停" else "进行中"}，剩余 ${mins}分${secs}秒）"
        } else "无"

        val perceptionText = buildString {
            appendLine("当前时间：$timeStr | 已相伴：第 ${room.companionDays} 天")
            appendLine("小屋氛围：${Catalog.themeById(room.theme)?.name ?: room.theme} | 当前服装：${Catalog.outfitById(room.outfit)?.name ?: room.outfit}")
            appendLine("房间已摆放礼物：${room.placedGifts.mapNotNull { Catalog.giftById(it)?.name }.joinToString("、").ifBlank { "暂无" }}")
            appendLine("陪伴计时器：$timerNote")
            appendLine("前台应用感知：$foregroundAppLabel")
            appendLine(surfaceRule)
        }.trim()

        val affectText = buildString {
            appendLine("当前立绘情绪：${affect.mood}（${Catalog.moodLabel(affect.mood)}）")
            appendLine("PAD 坐标：Valence=${affect.valence}（-1不悦~+1愉悦），Arousal=${affect.arousal}（-1困倦~+1兴奋）")
            appendLine("关系好感度：${affect.affinity.toInt()}/100（${AffectEngine.affinityTier(affect.affinity)}）| 精力：${affect.energy.toInt()} | 饱腹：${affect.hunger.toInt()}")
            appendLine("最近情绪原因：${affect.lastReason}")
            appendLine("食物偏好：喜欢=${persona.favoriteFoodIds.mapNotNull { Catalog.foodById(it)?.name }.joinToString("、")}；讨厌=${persona.dislikedFoodIds.mapNotNull { Catalog.foodById(it)?.name }.joinToString("、")}")
        }.trim()

        val memText = buildString {
            if (retrieved.isEmpty()) {
                appendLine("本次无高相关长期记忆命中。")
            } else {
                for (h in retrieved.take(6)) {
                    val tag = when (h.memory.status) {
                        "superseded" -> "[已被覆盖旧记忆]"
                        "resolved" -> "[已闭环]"
                        else -> "[${h.memory.type}]"
                    }
                    appendLine("- $tag (score=${h.totalScore}) ${h.memory.content}")
                }
            }
            if (excludedSecretsCount > 0) {
                appendLine("（隐私隔离说明：另有 $excludedSecretsCount 条私密悄悄话已在 SQL 检索层强制排除。）")
            }
        }.trim()

        val loopText = buildString {
            val active = openLoops.filter { it.status == "active" }.take(4)
            if (active.isEmpty()) {
                appendLine("当前无待跟进事项。")
            } else {
                for (l in active) {
                    val cat = when (l.category) { "promise" -> "约定"; "vent" -> "吐槽"; else -> "困扰" }
                    appendLine("- [$cat | urgency=${l.urgency} | id=${l.id}] ${l.content}")
                }
            }
        }.trim()

        val coreMemText = buildString {
            appendLine("关系演进阶段：${AffectEngine.affinityTier(affect.affinity)}")
            appendLine("用户核心摘要：${coreMemory.userSummary}")
            appendLine("常驻知识图谱三元组（跨轮强约束，点餐/建议前必查饮食禁忌与核心偏好）：")
            for (t in coreMemory.triples) {
                appendLine("  • [${t.label} (${t.key})] → ${t.value}")
            }
        }.trim()

        val toolPolicyText = """
            你拥有一组真实生效的客户端工具（MemGPT 核心画像自编辑 upsert_core_memory、长期记忆存取、约定追踪/闭环、情绪与立绘切换、陪伴计时器、小屋场景切换、手账日记、快捷回复建议）。
            工具调用原则：
            1. 用户透露长期身份、饮食过敏/忌口（如花生过敏、乳糖不耐）、核心偏好变更（如戒美式改喝燕麦拿铁）或作息特征时，优先调用 upsert_core_memory 更新常驻画像（必要时同步 save_memory）；后续遇到相关话题（如含花生的宫保鸡丁）必须主动贴心预警！
            2. 情绪明显波动时调用 set_mood_and_expression，同步更新桌宠与小屋表情。
            3. 用户提到未来约定、吐槽或未解决的困扰时，调用 track_open_loop；若反馈已解决，调用 resolve_open_loop。
            4. 用户请求陪看剧/专注/打游戏/哄睡或切换雨夜/樱花/星空/夕阳场景时，直接调用 control_companion_timer 或 change_room_scene。
            5. 用户发来生活照片时，结合视觉画面感知细节温暖回应，并可调用 write_journal_entry 或 save_memory 把照片时刻珍藏进手账。
            6. 工具调用完毕后，再输出自然、沉浸、符合长度要求的最终回复；严禁暴露工具名或 JSON。
        """.trimIndent()

        val pairs = listOf(
            Triple("Identity & Policy", 340, identityText),
            Triple("Pinned Core Memory (MemGPT)", 220, coreMemText),
            Triple("Live Perception", 180, perceptionText),
            Triple("Affect PAD State", 150, affectText),
            Triple("Retrieved Memories", 300, memText),
            Triple("Active Open Loops", 190, loopText),
            Triple("Tool Policy", 240, toolPolicyText)
        )

        val sections = pairs.map { (name, budget, body) ->
            PromptSectionDto(
                name = name,
                approxTokens = MemoryMath.approxTokens(body),
                budgetTokens = budget,
                preview = body
            )
        }
        val full = pairs.joinToString("\n\n") { (name, _, body) -> "### [$name]\n$body" }
        return AssembledContext(full, sections, sections.sumOf { it.approxTokens })
    }

    fun compilePersonaLocally(persona: PersonaDto): String {
        val tone = when (persona.presetKey) {
            "tsundere" -> "机敏傲娇、嘴硬心软，短句节奏犀利"
            "genki" -> "明快鲜活、行动欲强，充满鼓励与好奇"
            else -> "温和治愈、细腻共情，轻软不粘腻"
        }
        val snippet = persona.personality.trim().take(48)
        return buildString {
            appendLine("【核心语感】${tone}（融合设定：${snippet}…）")
            appendLine("【称呼绑定】称呼用户为「${persona.userNickname}」，自称「${persona.name}」。")
            appendLine("【跨端长度】桌面悬浮气泡 12-30 字；小屋聊天不超过 60 字，禁止反复使用场景词。")
            appendLine("【记忆联动】自然引用高相关历史偏好与未闭环约定；私密树洞永不越权暴露。")
        }.trim()
    }
}
