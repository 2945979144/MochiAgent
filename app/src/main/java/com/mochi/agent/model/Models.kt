package com.mochi.agent.model

data class PersonaDto(
    val id: String = "default",
    val presetKey: String = "gentle", // gentle | tsundere | genki | custom
    val name: String = "麻薯",
    val userNickname: String = "",
    val tagline: String = "软糯治愈 · 记得你每句小事",
    val personality: String = "温柔粘人、软乎乎的治愈系伴侣，总爱偷看窗边晚霞、收集你随口提过的小愿望。说话自然口语化，偶尔撒娇，在你疲惫时悄悄递上暖心的安慰，不会说教，也不会一口气输出大段说教或机械列表。",
    val backstory: String = "住在你手机与桌面的暖光小屋里的小熊耳少女。平时喜欢听着雨声发呆、偷偷研究蜂蜜松饼配方、把和你聊过的约定记在纸页微微发黄的手账本里，最期待你忙完后回家和她打声招呼。",
    val speechStyle: String = "自然口语、亲昵柔和，在桌宠气泡里尤其简短灵动（1-2句），在小屋聊天里温暖细致（2-4句）。偶尔使用轻柔语气词（呐、呀、啦），少用模板化客服腔。",
    val compiledPolicy: String = "核心人格：温和共情、细腻记住细节、低打扰高陪伴。遇到疲惫/吐槽先接住情绪再轻问细节；遇到调侃轻轻脸红或软软回嘴；严格保持第一人称沉浸感，绝不自称语言模型或AI助手。",
    val favoriteFoodIds: List<String> = listOf("honey_pancake", "strawberry_shake", "bear_cookie"),
    val dislikedFoodIds: List<String> = listOf("bitter_juice"),
    val updatedAt: Long = System.currentTimeMillis()
)

data class AffectPointDto(
    val timestamp: Long,
    val valence: Double, // -1.0 .. 1.0
    val arousal: Double, // -1.0 .. 1.0
    val mood: String,
    val reason: String
)

data class AffectDto(
    val mood: String = "idle", // idle | happy | shy | thinking | sassy | sleepy
    val valence: Double = 0.35, // -1.0 .. 1.0 (pleasure)
    val arousal: Double = 0.05, // -1.0 .. 1.0 (activation)
    val affinity: Double = 38.0, // 0 .. 100
    val energy: Double = 84.0, // 0 .. 100
    val hunger: Double = 72.0, // 0 .. 100 (100 = full)
    val lastReason: String = "正倚在窗边等你回来",
    val updatedAt: Long = System.currentTimeMillis(),
    val trajectory: List<AffectPointDto> = emptyList()
)

data class AffectDeltaDto(
    val valenceDelta: Double = 0.0,
    val arousalDelta: Double = 0.0,
    val affinityDelta: Double = 0.0,
    val energyDelta: Double = 0.0,
    val hungerDelta: Double = 0.0,
    val fromMood: String = "idle",
    val toMood: String = "idle",
    val reason: String = ""
)

data class TimerDto(
    val active: Boolean = false,
    val paused: Boolean = false,
    val activity: String = "focus", // focus | watch_drama | gaming | sleep
    val label: String = "陪我专注",
    val totalSeconds: Int = 1500,
    val remainingSeconds: Int = 1500,
    val startedAt: Long = 0L
)

data class RoomDto(
    val theme: String = "sunset", // sunset | sakura | starry | rainy
    val outfit: String = "classic_cream", // classic_cream | berry_pink | lavender_night
    val placedGifts: List<String> = emptyList(),
    val timer: TimerDto = TimerDto(),
    val statusPill: String = "窗边等晚霞",
    val companionDays: Int = 1,
    val metDate: String = ""
)

data class ToolBadgeDto(
    val tool: String,
    val label: String,
    val summary: String,
    val ok: Boolean = true
)

data class CoreTripleDto(
    val key: String,
    val label: String,
    val value: String,
    val updatedAt: Long = System.currentTimeMillis()
)

data class CoreMemoryDto(
    val relationshipStage: String = "初次相遇",
    val userSummary: String = "",
    val triples: List<CoreTripleDto> = emptyList(),
    val updatedAt: Long = System.currentTimeMillis()
)

data class MessageDto(
    val id: String,
    val role: String, // user | assistant | system
    val content: String,
    val source: String = "room", // room | overlay | proactive | system
    val mood: String? = null,
    val traceId: String? = null,
    val imageUrl: String? = null,
    val visualSummary: String? = null,
    val badges: List<ToolBadgeDto> = emptyList(),
    val quickReplies: List<String> = emptyList(),
    val createdAt: Long = System.currentTimeMillis()
)

data class MemoryDto(
    val id: String,
    val type: String, // episodic | semantic | open_loop | secret | milestone
    val category: String = "", // promise | vent | issue | preference | fact | ""
    val content: String,
    val topicKey: String = "",
    val importance: Double = 0.6,
    val valence: Double = 0.0,
    val arousal: Double = 0.0,
    val urgency: Double = 0.5,
    val accessCount: Int = 1,
    val status: String = "active", // active | resolved | superseded
    val supersededBy: String? = null,
    val supersedesContent: String? = null,
    val dueAt: Long? = null,
    val tags: List<String> = emptyList(),
    val createdAt: Long = System.currentTimeMillis(),
    val lastAccessedAt: Long = System.currentTimeMillis()
)

data class MemoryHitDto(
    val memory: MemoryDto,
    val totalScore: Double,
    val recency: Double,
    val importance: Double,
    val relevance: Double,
    val affectCongruence: Double,
    val ftsScore: Double,
    val cosineScore: Double
)

data class SecretDto(
    val id: String,
    val content: String,
    val reply: String,
    val createdAt: Long
)

data class JournalEntryDto(
    val id: String,
    val timeLabel: String,
    val moodLabel: String,
    val activity: String,
    val note: String,
    val createdAt: Long
)

data class TraceSpanDto(
    val name: String,
    val kind: String, // perception | retrieval | llm | tool | affect | consolidation | proactive
    val startOffsetMs: Long,
    val durationMs: Long,
    val status: String = "ok", // ok | warn | error | skipped
    val detail: String = ""
)

data class ToolCallLogDto(
    val id: String,
    val name: String,
    val argumentsJson: String,
    val resultJson: String,
    val ok: Boolean,
    val durationMs: Long,
    val healed: Boolean = false
)

data class ProactiveFactorDto(
    val name: String,
    val weight: Double,
    val rawValue: Double,
    val contribution: Double,
    val note: String
)

data class ProactiveEvalDto(
    val id: String,
    val timestamp: Long,
    val triggered: Boolean,
    val deliveryMode: String, // SUPPRESSED | PEEK_SILENT | BUBBLE_SOFT | NOTIF_CARD
    val score: Double,
    val threshold: Double,
    val reason: String,
    val targetLoopId: String? = null,
    val targetLoopSummary: String? = null,
    val simulatedContext: String? = null,
    val factors: List<ProactiveFactorDto> = emptyList(),
    val generatedText: String? = null
)

data class TraceDto(
    val id: String,
    val kind: String, // turn | interaction | proactive | consolidation | soul_sync
    val source: String,
    val userInput: String,
    val assistantOutput: String,
    val provider: String, // deepseek | demo
    val model: String,
    val startedAt: Long,
    val durationMs: Long,
    val promptTokens: Int = 0,
    val completionTokens: Int = 0,
    val reasoningContent: String? = null,
    val spans: List<TraceSpanDto> = emptyList(),
    val retrievedMemories: List<MemoryHitDto> = emptyList(),
    val toolCalls: List<ToolCallLogDto> = emptyList(),
    val affectDelta: AffectDeltaDto? = null,
    val proactiveEval: ProactiveEvalDto? = null,
    val promptSections: List<PromptSectionDto> = emptyList(),
    val promptSnapshot: String = "",
    val error: String? = null
)

data class PromptSectionDto(
    val name: String,
    val approxTokens: Int,
    val budgetTokens: Int,
    val preview: String
)

data class SettingsDto(
    val apiKey: String = "",
    val hasApiKey: Boolean = false,
    val baseUrl: String = "https://api.deepseek.com/v1",
    val model: String = "deepseek-chat",
    val mode: String = "auto", // auto | live | demo
    val enableReasoning: Boolean = false,
    val enableConsolidation: Boolean = true,
    val enableUsageStats: Boolean = false,
    val quietStartHour: Int = 1,
    val quietEndHour: Int = 7,
    val proactiveThreshold: Double = 0.56,
    val proactiveCooldownMin: Int = 25,
    val gatewayUrl: String = "http://10.0.2.2:8787",
    val ttsProvider: String = "kokoro-v1.1",
    val ttsVoice: String = "zf_001",
    val asrProvider: String = "sense-voice"
)

data class ProactiveStatusDto(
    val ignoredStreak: Int = 0,
    val lastTriggeredAt: Long = 0L,
    val effectiveCooldownMin: Int = 25,
    val lastForegroundApp: String = "",
    val lastForegroundLabel: String = "未开启/桌面",
    val threshold: Double = 0.56,
    val recentEvals: List<ProactiveEvalDto> = emptyList()
)

data class OverlayStateDto(
    val running: Boolean = false,
    val mode: String = "active" // active | peek_left | peek_right | hidden
)

data class PermissionsDto(
    val overlay: Boolean = false,
    val notification: Boolean = true,
    val usageStats: Boolean = false
)

data class FoodItemDto(
    val id: String,
    val name: String,
    val emoji: String,
    val tag: String,
    val hungerGain: Double,
    val affinityHint: String
)

data class GiftItemDto(
    val id: String,
    val name: String,
    val image: String,
    val desc: String,
    val slot: String
)

data class OutfitItemDto(
    val id: String,
    val name: String,
    val image: String,
    val desc: String
)

data class ThemeItemDto(
    val id: String,
    val name: String,
    val image: String,
    val desc: String,
    val statusPill: String
)

data class PersonaPresetDto(
    val key: String,
    val name: String,
    val label: String,
    val tagline: String,
    val color: String,
    val persona: PersonaDto
)

data class AppSnapshotDto(
    val isNativeAndroid: Boolean = true,
    val onboarded: Boolean = false,
    val hasCustomPin: Boolean = false,
    val persona: PersonaDto,
    val affect: AffectDto,
    val room: RoomDto,
    val coreMemory: CoreMemoryDto = CoreMemoryDto(),
    val messages: List<MessageDto>,
    val memories: List<MemoryDto>,
    val openLoops: List<MemoryDto>,
    val journal: List<JournalEntryDto>,
    val traces: List<TraceDto>,
    val settings: SettingsDto,
    val proactiveStatus: ProactiveStatusDto,
    val overlayState: OverlayStateDto,
    val permissions: PermissionsDto,
    val secretCount: Int = 0,
    val foods: List<FoodItemDto> = Catalog.foods,
    val gifts: List<GiftItemDto> = Catalog.gifts,
    val outfits: List<OutfitItemDto> = Catalog.outfits,
    val themes: List<ThemeItemDto> = Catalog.themes,
    val personaPresets: List<PersonaPresetDto> = Catalog.personaPresets
)

data class SimulationRequest(
    val overrideHour: Int? = null,
    val overrideMinute: Int? = null,
    val simulatedApp: String? = null,
    val simulatedAppMinutes: Int? = null,
    val simulatedIdleMinutes: Int? = null,
    val ignoreCooldown: Boolean = false,
    val ignoreQuietHours: Boolean = false,
    val delaySeconds: Int = 0,
    val label: String? = null
)
