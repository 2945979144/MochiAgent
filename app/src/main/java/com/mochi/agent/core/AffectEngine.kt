package com.mochi.agent.core

import com.mochi.agent.model.AffectDeltaDto
import com.mochi.agent.model.AffectDto
import com.mochi.agent.model.AffectPointDto
import kotlin.math.exp
import kotlin.math.max

/**
 * Continuous 2D+1 PAD / Russell Circumplex-inspired affect engine.
 * - Valence: [-1.0, 1.0] (displeasure <-> pleasure)
 * - Arousal: [-1.0, 1.0] (calm/sleepy <-> energized/activated)
 * - Affinity: [0.0, 100.0] with gentle diminishing sensitivity
 * - Homeostatic decay pulls extreme valence/arousal smoothly back toward persona baseline over time.
 */
object AffectEngine {
    private val VALID_MOODS = setOf("idle", "happy", "shy", "thinking", "sassy", "sleepy")
    private const val MAX_TRAJECTORY = 18

    fun applyHomeostasis(state: AffectDto, presetKey: String, nowMs: Long): AffectDto {
        val hours = max(0.0, (nowMs - state.updatedAt) / 3_600_000.0)
        if (hours < 0.08) return state
        val (baseV, baseA) = when (presetKey) {
            "tsundere" -> 0.12 to 0.18
            "genki" -> 0.45 to 0.35
            else -> 0.30 to 0.04
        }
        val keep = exp(-0.18 * hours)
        val newV = MemoryMath.round3(baseV + (state.valence - baseV) * keep)
        val newA = MemoryMath.round3(baseA + (state.arousal - baseA) * keep)
        val newHunger = MemoryMath.round3((state.hunger - hours * 3.8).coerceIn(18.0, 100.0))
        val newEnergy = MemoryMath.round3((state.energy - hours * 1.4).coerceIn(25.0, 100.0))
        return state.copy(
            valence = newV,
            arousal = newA,
            hunger = newHunger,
            energy = newEnergy,
            mood = deriveMood(newV, newA, state.energy, presetKey, null)
        )
    }

    fun applyShift(
        current: AffectDto,
        presetKey: String,
        requestedMood: String?,
        valenceDelta: Double,
        arousalDelta: Double,
        affinityDelta: Double = 0.0,
        energyDelta: Double = 0.0,
        hungerDelta: Double = 0.0,
        reason: String,
        nowMs: Long = System.currentTimeMillis()
    ): Pair<AffectDto, AffectDeltaDto> {
        // Momentum & bounded per-turn delta prevent jarring mood teleportation
        val boundedV = valenceDelta.coerceIn(-0.45, 0.45)
        val boundedA = arousalDelta.coerceIn(-0.45, 0.45)
        val boundedAff = affinityDelta.coerceIn(-3.0, 6.0)
        val boundedE = energyDelta.coerceIn(-15.0, 20.0)
        val boundedH = hungerDelta.coerceIn(-10.0, 35.0)

        // Persona-modulated damping
        val vMult = if (presetKey == "tsundere" && boundedV < 0) 0.72 else 1.0
        val newV = MemoryMath.round3((current.valence + boundedV * vMult).coerceIn(-0.95, 0.98))
        val newA = MemoryMath.round3((current.arousal + boundedA).coerceIn(-0.95, 0.98))
        val newAff = MemoryMath.round3((current.affinity + boundedAff).coerceIn(0.0, 100.0))
        val newE = MemoryMath.round3((current.energy + boundedE).coerceIn(10.0, 100.0))
        val newH = MemoryMath.round3((current.hunger + boundedH).coerceIn(5.0, 100.0))

        val nextMood = deriveMood(newV, newA, newE, presetKey, requestedMood)
        val point = AffectPointDto(nowMs, newV, newA, nextMood, reason.ifBlank { "情绪微调" })
        val nextTrail = (current.trajectory + point).takeLast(MAX_TRAJECTORY)

        val updated = current.copy(
            mood = nextMood,
            valence = newV,
            arousal = newA,
            affinity = newAff,
            energy = newE,
            hunger = newH,
            lastReason = reason.ifBlank { current.lastReason },
            updatedAt = nowMs,
            trajectory = nextTrail
        )
        val delta = AffectDeltaDto(
            valenceDelta = MemoryMath.round3(newV - current.valence),
            arousalDelta = MemoryMath.round3(newA - current.arousal),
            affinityDelta = MemoryMath.round3(newAff - current.affinity),
            energyDelta = MemoryMath.round3(newE - current.energy),
            hungerDelta = MemoryMath.round3(newH - current.hunger),
            fromMood = current.mood,
            toMood = nextMood,
            reason = reason
        )
        return updated to delta
    }

    fun deriveMood(
        valence: Double,
        arousal: Double,
        energy: Double,
        presetKey: String,
        explicitMood: String?
    ): String {
        val clean = explicitMood?.lowercase()?.trim()
        if (clean != null && clean in VALID_MOODS && clean != "idle") {
            return clean
        }
        return when {
            energy < 28.0 || arousal < -0.45 -> "sleepy"
            valence >= 0.48 && arousal >= 0.22 -> "happy"
            valence >= 0.30 && arousal < -0.05 && presetKey == "gentle" -> "shy"
            valence <= -0.10 && arousal >= 0.12 -> "sassy"
            valence <= -0.15 && presetKey == "tsundere" -> "sassy"
            valence <= -0.20 -> "sleepy"
            else -> "idle"
        }
    }

    fun affinityTier(affinity: Double): String = when {
        affinity >= 85 -> "Lv.5 灵魂共振"
        affinity >= 65 -> "Lv.4 默契挚友"
        affinity >= 45 -> "Lv.3 贴心拍档"
        affinity >= 25 -> "Lv.2 温暖熟络"
        else -> "Lv.1 初次相遇"
    }
}
