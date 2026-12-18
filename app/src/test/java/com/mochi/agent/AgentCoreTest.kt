package com.mochi.agent

import com.mochi.agent.core.AffectEngine
import com.mochi.agent.core.ContextAssembler
import com.mochi.agent.core.MemoryMath
import com.mochi.agent.core.ProactiveEngine
import com.mochi.agent.model.*
import org.junit.Assert.*
import org.junit.Test

class AgentCoreTest {

    @Test
    fun cjkTokenizeAndHybridSimilarityMatchesCoffeeSynonyms() {
        val qTokens = MemoryMath.tokenize("我平时喝什么咖啡")
        val docTokens = MemoryMath.tokenize("阿眠平时习惯喝冰美式提神")
        assertTrue(qTokens.contains("咖啡"))
        assertTrue(docTokens.contains("美式"))
        assertTrue("synonym bridge should activate", docTokens.contains("syn_咖啡"))
        val sim = MemoryMath.cosineSimilarity(MemoryMath.termFreq(qTokens), MemoryMath.termFreq(docTokens))
        assertTrue("expected non-zero similarity, got $sim", sim > 0.12)
    }

    @Test
    fun conflictDetectionFlagsDrinkPreferenceUpdate() {
        val oldMem = MemoryDto(
            id = "m1",
            type = "semantic",
            content = "阿眠平时习惯喝冰美式提神",
            topicKey = "drink_preference",
            status = "active"
        )
        val incoming = "阿眠最近戒掉美式了，现在只喝无糖燕麦拿铁"
        val topic = MemoryMath.inferTopicKey(incoming)
        assertEquals("drink_preference", topic)
        assertEquals(MemoryMath.MatchKind.CONFLICT, MemoryMath.isNearDuplicateOrConflict(oldMem, incoming, topic))
    }

    @Test
    fun recencyDecayStrengthensWithAccessCount() {
        val now = 1_700_000_000_000L
        val threeDaysAgo = now - 72 * 3_600_000L
        val rare = MemoryMath.recencyScore(threeDaysAgo, 1, now)
        val frequent = MemoryMath.recencyScore(threeDaysAgo, 12, now)
        assertTrue("repeated recall should decay slower: $frequent vs $rare", frequent > rare)
    }

    @Test
    fun affectEngineBoundsDeltasAndAppliesHomeostasis() {
        val base = AffectDto(mood = "idle", valence = 0.2, arousal = 0.0, affinity = 40.0, updatedAt = 1_000_000L)
        val (shifted, delta) = AffectEngine.applyShift(base, "gentle", "happy", 5.0, 5.0, 20.0, reason = "big spike", nowMs = 1_000_000L)
        assertTrue("valence delta must be bounded", delta.valenceDelta <= 0.451)
        assertTrue("affinity delta must be bounded", delta.affinityDelta <= 6.01)
        assertEquals("happy", shifted.mood)

        val later = AffectEngine.applyHomeostasis(shifted, "gentle", 1_000_000L + 10 * 3_600_000L)
        assertTrue("valence should drift toward baseline", later.valence < shifted.valence)
    }

    @Test
    fun proactiveEngineSuppressesOnIgnoredStreakAndQuietHours() {
        val now = 1_700_000_000_000L
        val loop = MemoryDto(
            id = "l1", type = "open_loop", category = "issue",
            content = "换季晚上总失眠", topicKey = "sleep_health",
            urgency = 0.80, valence = -0.5, dueAt = now - 60_000L
        )
        val settings = SettingsDto(quietStartHour = 1, quietEndHour = 7, proactiveThreshold = 0.56, proactiveCooldownMin = 25)
        val affect = AffectDto(valence = -0.1, arousal = -0.1)

        val activeEval = ProactiveEngine.evaluate(
            openLoops = listOf(loop), affect = affect, settings = settings,
            ignoredStreak = 0, lastTriggeredAt = 0L, lastUserMessageAt = now - 90 * 60_000L,
            foregroundAppPkg = "com.xingin.xhs", foregroundAppMinutes = 25,
            sim = SimulationRequest(overrideHour = 23, overrideMinute = 15, ignoreCooldown = true),
            nowMs = now
        )
        assertTrue("should trigger at 23:15 while browsing XHS with overdue loop", activeEval.triggered)

        val backoffEval = ProactiveEngine.evaluate(
            openLoops = listOf(loop), affect = affect, settings = settings,
            ignoredStreak = 4, lastTriggeredAt = now - 10 * 60_000L, lastUserMessageAt = now - 5 * 60_000L,
            foregroundAppPkg = "com.ss.android.lark", foregroundAppMinutes = 30,
            sim = SimulationRequest(overrideHour = 3, overrideMinute = 0),
            nowMs = now
        )
        assertFalse("should suppress during quiet hours + cooldown + ignored streak", backoffEval.triggered)
        assertEquals("SUPPRESSED", backoffEval.deliveryMode)
        assertTrue(ProactiveEngine.effectiveCooldownMinutes(25, 3) > ProactiveEngine.effectiveCooldownMinutes(25, 0))
    }

    @Test
    fun contextAssemblerPinsMemGptCoreMemoryTriplesForZeroMissCrossTurnSafety() {
        val core = CoreMemoryDto(
            relationshipStage = "Stage 3 · 贴心拍档",
            userSummary = "深夜写代码偏爱安静陪伴",
            triples = listOf(
                CoreTripleDto("diet_allergy", "饮食禁忌", "对花生严重过敏（宫保鸡丁等需预警）", 1_700_000_000_000L)
            )
        )
        val assembled = ContextAssembler.assemble(
            persona = PersonaDto(),
            affect = AffectDto(),
            room = RoomDto(),
            coreMemory = core,
            retrieved = emptyList(),
            openLoops = emptyList(),
            source = "room",
            foregroundAppLabel = "Mochi 小屋",
            excludedSecretsCount = 1,
            nowMs = 1_700_000_000_000L
        )
        assertTrue("Pinned Core Memory must be in system prompt even when RAG retrieved is empty",
            assembled.systemPrompt.contains("对花生严重过敏"))
        assertTrue(assembled.sections.any { it.name.contains("Core Memory") })
    }
}
