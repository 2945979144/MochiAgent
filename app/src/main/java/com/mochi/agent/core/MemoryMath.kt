package com.mochi.agent.core

import com.mochi.agent.model.MemoryDto
import com.mochi.agent.model.MemoryHitDto
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.sqrt

/**
 * Pure-Kotlin memory tokenization & Generative-Agents-inspired hybrid scoring math.
 * Kept free of Android framework dependencies so it is 100% covered by fast JVM unit tests.
 *
 * Scoring formula:
 *   Total = 0.25 * Recency + 0.20 * Importance + 0.45 * Relevance + 0.10 * AffectCongruence
 * where:
 *   - Recency uses exponential decay strengthened by spaced-repetition access_count
 *   - Relevance blends SQLite FTS4 CJK-bigram hit score (0.55) + char-n-gram cosine similarity (0.45)
 *   - AffectCongruence rewards memories whose emotional valence aligns with the companion's current affect
 */
object MemoryMath {
    const val W_RECENCY = 0.25
    const val W_IMPORTANCE = 0.20
    const val W_RELEVANCE = 0.45
    const val W_AFFECT = 0.10

    private val STOP_WORDS = setOf(
        "的", "了", "呢", "吗", "啊", "呀", "吧", "哦", "嗯", "在", "是", "我", "你", "她", "他", "它",
        "都", "就", "也", "还", "和", "与", "跟", "把", "被", "让", "给", "这", "那", "一个", "一下",
        "什么", "怎么", "可以", "今天", "最近", "已经", "the", "a", "an", "is", "to", "of", "and", "in"
    )

    private val SYNONYM_MAP = mapOf(
        "咖啡" to "咖啡",
        "美式" to "咖啡",
        "拿铁" to "咖啡",
        "燕麦" to "饮品",
        "饮品" to "饮品",
        "奶茶" to "饮品",
        "睡眠" to "睡眠",
        "失眠" to "睡眠",
        "睡不着" to "睡眠",
        "睡不好" to "睡眠",
        "熬夜" to "睡眠",
        "甜品" to "甜品",
        "舒芙蕾" to "甜品",
        "松饼" to "甜品",
        "蛋糕" to "甜品",
        "看剧" to "娱乐",
        "追剧" to "娱乐",
        "工作" to "工作",
        "面试" to "工作",
        "加班" to "工作",
        "通勤" to "通勤",
        "地铁" to "通勤"
    )

    private fun isCjk(ch: Char): Boolean {
        val code = ch.code
        return (code in 0x4E00..0x9FFF) || (code in 0x3400..0x4DBF)
    }

    /**
     * Generates CJK unigrams + bigrams plus lowercased alphanumeric tokens for FTS4 indexing
     * and local cosine similarity (works cleanly on Android stock SQLite without ICU/FTS5).
     */
    fun tokenize(text: String): List<String> {
        if (text.isBlank()) return emptyList()
        val cleaned = text.lowercase()
        val result = ArrayList<String>()
        val asciiBuf = StringBuilder()
        val cjkRun = StringBuilder()

        fun flushAscii() {
            if (asciiBuf.isNotEmpty()) {
                val tok = asciiBuf.toString()
                if (tok.length >= 2 && tok !in STOP_WORDS) {
                    result.add(tok)
                }
                asciiBuf.setLength(0)
            }
        }

        fun flushCjk() {
            if (cjkRun.isNotEmpty()) {
                val s = cjkRun.toString()
                for (i in s.indices) {
                    val uni = s.substring(i, i + 1)
                    if (uni !in STOP_WORDS) result.add(uni)
                    if (i + 1 < s.length) {
                        val bi = s.substring(i, i + 2)
                        if (bi !in STOP_WORDS) result.add(bi)
                        SYNONYM_MAP[bi]?.let { result.add("syn_$it") }
                    }
                    if (i + 2 < s.length) {
                        val tri = s.substring(i, i + 3)
                        SYNONYM_MAP[tri]?.let { result.add("syn_$it") }
                    }
                }
                cjkRun.setLength(0)
            }
        }

        for (ch in cleaned) {
            when {
                isCjk(ch) -> {
                    flushAscii()
                    cjkRun.append(ch)
                }
                ch.isLetterOrDigit() -> {
                    flushCjk()
                    asciiBuf.append(ch)
                }
                else -> {
                    flushAscii()
                    flushCjk()
                }
            }
        }
        flushAscii()
        flushCjk()
        return result
    }

    fun toFtsDocument(text: String, tags: List<String> = emptyList(), topicKey: String = ""): String {
        val tokens = ArrayList<String>()
        tokens.addAll(tokenize(text))
        for (tag in tags) tokens.addAll(tokenize(tag))
        if (topicKey.isNotBlank()) tokens.addAll(tokenize(topicKey.replace('_', ' ')))
        return tokens.joinToString(" ")
    }

    fun toFtsQuery(query: String): String {
        val tokens = tokenize(query).distinct()
            .filter { it.isNotBlank() && it.none { c -> c == '"' || c == '*' || c == '\'' } }
            .sortedByDescending { it.length }
            .take(12)
        if (tokens.isEmpty()) return ""
        return tokens.joinToString(" OR ")
    }

    fun termFreq(tokens: List<String>): Map<String, Double> {
        if (tokens.isEmpty()) return emptyMap()
        val map = HashMap<String, Double>()
        for (t in tokens) {
            // Upweight bigrams & synonym anchors slightly over single characters
            val weight = when {
                t.startsWith("syn_") -> 1.35
                t.length >= 2 -> 1.5
                else -> 0.55
            }
            map[t] = (map[t] ?: 0.0) + weight
        }
        return map
    }

    fun cosineSimilarity(a: Map<String, Double>, b: Map<String, Double>): Double {
        if (a.isEmpty() || b.isEmpty()) return 0.0
        var dot = 0.0
        var normA = 0.0
        var normB = 0.0
        for ((k, va) in a) {
            normA += va * va
            val vb = b[k]
            if (vb != null) dot += va * vb
        }
        for (vb in b.values) normB += vb * vb
        val denom = sqrt(normA) * sqrt(normB)
        return if (denom <= 1e-9) 0.0 else (dot / denom).coerceIn(0.0, 1.0)
    }

    /**
     * Ebbinghaus-inspired recency decay with spaced-repetition stability boost.
     */
    fun recencyScore(lastAccessedAt: Long, accessCount: Int, nowMs: Long): Double {
        val hours = max(0.0, (nowMs - lastAccessedAt) / 3_600_000.0)
        // Base half-life ~ 48h, strengthened logarithmically by repeated recalls
        val stability = 1.0 + 0.45 * ln((max(1, accessCount) + 1).toDouble())
        val decayRate = 0.0145 / stability
        return exp(-decayRate * hours).coerceIn(0.05, 1.0)
    }

    fun affectCongruence(memoryValence: Double, currentValence: Double): Double {
        val diff = abs(memoryValence.coerceIn(-1.0, 1.0) - currentValence.coerceIn(-1.0, 1.0))
        return (1.0 - diff / 2.0).coerceIn(0.0, 1.0)
    }

    fun inferTopicKey(content: String): String {
        val s = content.lowercase()
        return when {
            listOf("咖啡", "美式", "拿铁", "燕麦", "喝茶", "奶茶").any { it in s } -> "drink_preference"
            listOf("睡眠", "失眠", "睡不着", "睡不好", "熬夜").any { it in s } -> "sleep_health"
            listOf("舒芙蕾", "甜品", "蛋糕", "松饼", "草莓").any { it in s } -> "dessert_plan"
            listOf("面试", "offer", "简历", "答辩").any { it in s } -> "interview_career"
            listOf("地铁", "通勤", "早高峰", "上班").any { it in s } -> "commute"
            listOf("加班", "老板", "项目", "deadline").any { it in s } -> "work_stress"
            listOf("猫", "狗", "宠物", "小猫").any { it in s } -> "pet_wish"
            listOf("忌口", "过敏", "乳糖", "不吃", "讨厌吃").any { it in s } -> "diet_restriction"
            else -> ""
        }
    }

    fun isNearDuplicateOrConflict(existing: MemoryDto, incomingContent: String, incomingTopic: String): MatchKind {
        if (existing.status != "active") return MatchKind.NONE
        val tfA = termFreq(tokenize(existing.content))
        val tfB = termFreq(tokenize(incomingContent))
        val sim = cosineSimilarity(tfA, tfB)
        if (sim >= 0.78) return MatchKind.DUPLICATE
        val conflictCues = listOf("戒掉", "改喝", "现在只", "不喝", "不再", "其实不", "换成", "改成", "讨厌", "取消")
        val hasConflictCue = conflictCues.any { it in incomingContent }
        val sameTopic = incomingTopic.isNotBlank() && existing.topicKey.isNotBlank() && incomingTopic == existing.topicKey
        if (sameTopic && (hasConflictCue || sim >= 0.34) && existing.type == "semantic") {
            return MatchKind.CONFLICT
        }
        return MatchKind.NONE
    }

    enum class MatchKind { NONE, DUPLICATE, CONFLICT }

    fun scoreCandidate(
        memory: MemoryDto,
        queryTf: Map<String, Double>,
        queryRaw: String,
        ftsNormalized: Double,
        currentValence: Double,
        nowMs: Long
    ): MemoryHitDto {
        val rec = recencyScore(memory.lastAccessedAt, memory.accessCount, nowMs)
        val imp = memory.importance.coerceIn(0.0, 1.0)
        val memTf = termFreq(tokenize(memory.content + " " + memory.tags.joinToString(" ")))
        val cos = cosineSimilarity(queryTf, memTf)
        val fts = ftsNormalized.coerceIn(0.0, 1.0)
        val rel = if (queryRaw.isBlank()) {
            0.35 * imp + 0.15
        } else {
            val exactBonus = if (queryRaw.length >= 2 && memory.content.contains(queryRaw, ignoreCase = true)) 0.18 else 0.0
            (0.50 * fts + 0.50 * cos + exactBonus).coerceIn(0.0, 1.0)
        }
        val aff = affectCongruence(memory.valence, currentValence)
        var total = W_RECENCY * rec + W_IMPORTANCE * imp + W_RELEVANCE * rel + W_AFFECT * aff
        if (memory.status == "superseded") total *= 0.35
        if (memory.status == "resolved") total *= 0.65
        return MemoryHitDto(
            memory = memory,
            totalScore = round3(total),
            recency = round3(rec),
            importance = round3(imp),
            relevance = round3(rel),
            affectCongruence = round3(aff),
            ftsScore = round3(fts),
            cosineScore = round3(cos)
        )
    }

    fun approxTokens(text: String): Int {
        if (text.isEmpty()) return 0
        var cjk = 0
        var other = 0
        for (ch in text) {
            if (isCjk(ch)) cjk++ else other++
        }
        return max(1, (cjk * 1.15 + other / 3.6).toInt())
    }

    fun round3(v: Double): Double = kotlin.math.round(v * 1000.0) / 1000.0
    fun clamp(v: Double, lo: Double, hi: Double): Double = min(hi, max(lo, v))
}
