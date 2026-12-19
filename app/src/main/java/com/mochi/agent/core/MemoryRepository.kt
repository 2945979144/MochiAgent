package com.mochi.agent.core

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import com.google.gson.reflect.TypeToken
import com.mochi.agent.BuildConfig
import com.mochi.agent.model.*
import java.util.UUID
import kotlin.math.min

data class MemorySearchResult(
    val hits: List<MemoryHitDto>,
    val excludedSecretsCount: Int
)

data class MemorySaveOutcome(
    val status: String, // inserted | duplicate | superseded
    val memory: MemoryDto,
    val supersededMemory: MemoryDto? = null
)

class MemoryRepository(context: Context) {
    private val dbHelper = MochiDatabase(context.applicationContext)
    private val lock = Any()

    init {
        synchronized(lock) {
            if (getKv("seeded") != "1") {
                seedFreshFirstMeet()
            }
        }
    }

    fun isOnboarded(): Boolean = synchronized(lock) { getKv("onboarded") == "1" }
    fun hasCustomPin(): Boolean = synchronized(lock) { getKv("has_custom_pin") == "1" }

    private fun getKv(key: String): String? {
        val db = dbHelper.readableDatabase
        db.query("kv_store", arrayOf("v"), "k=?", arrayOf(key), null, null, null).use { c ->
            return if (c.moveToFirst()) c.getString(0) else null
        }
    }

    private fun putKv(key: String, value: String) {
        val db = dbHelper.writableDatabase
        val cv = ContentValues().apply {
            put("k", key)
            put("v", value)
            put("updated_at", System.currentTimeMillis())
        }
        db.insertWithOnConflict("kv_store", null, cv, android.database.sqlite.SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getPersona(): PersonaDto = synchronized(lock) {
        val raw = getKv("persona") ?: return PersonaDto()
        runCatching { JsonCodec.gson.fromJson(raw, PersonaDto::class.java) }.getOrDefault(PersonaDto())
    }

    fun savePersona(persona: PersonaDto) = synchronized(lock) {
        putKv("persona", JsonCodec.toJson(persona))
    }

    fun getAffect(): AffectDto = synchronized(lock) {
        val raw = getKv("affect") ?: return AffectDto()
        runCatching { JsonCodec.gson.fromJson(raw, AffectDto::class.java) }.getOrDefault(AffectDto())
    }

    fun saveAffect(affect: AffectDto) = synchronized(lock) {
        putKv("affect", JsonCodec.toJson(affect))
    }

    fun getRoom(): RoomDto = synchronized(lock) {
        val raw = getKv("room") ?: return RoomDto()
        runCatching { JsonCodec.gson.fromJson(raw, RoomDto::class.java) }.getOrDefault(RoomDto())
    }

    fun saveRoom(room: RoomDto) = synchronized(lock) {
        putKv("room", JsonCodec.toJson(room))
    }

    fun getSettings(): SettingsDto = synchronized(lock) {
        val preseeded = BuildConfig.DEFAULT_DEEPSEEK_KEY.isNotBlank()
        val raw = getKv("settings")
        val parsed = if (raw == null) SettingsDto() else runCatching { JsonCodec.gson.fromJson(raw, SettingsDto::class.java) }.getOrDefault(SettingsDto())
        parsed.copy(hasApiKey = parsed.apiKey.isNotBlank() || preseeded)
    }

    fun resolveEffectiveSettings(): SettingsDto = synchronized(lock) {
        val s = getSettings()
        val effKey = s.apiKey.trim().ifBlank { BuildConfig.DEFAULT_DEEPSEEK_KEY.trim() }
        s.copy(apiKey = effKey, hasApiKey = effKey.isNotBlank())
    }

    fun getCoreMemory(): CoreMemoryDto = synchronized(lock) {
        val raw = getKv("core_memory") ?: return defaultCoreMemory()
        runCatching { JsonCodec.gson.fromJson(raw, CoreMemoryDto::class.java) }.getOrDefault(defaultCoreMemory())
    }

    fun saveCoreMemory(cm: CoreMemoryDto) = synchronized(lock) {
        putKv("core_memory", JsonCodec.toJson(cm))
    }

    fun upsertCoreTriple(slotKey: String, label: String, value: String, summaryPatch: String? = null): CoreMemoryDto = synchronized(lock) {
        val cur = getCoreMemory()
        val now = System.currentTimeMillis()
        val cleanKey = slotKey.trim().lowercase().replace(Regex("[^a-z0-9_\\u4e00-\\u9fa5]"), "_").ifBlank { "fact_${cur.triples.size + 1}" }
        val nextTriples = ArrayList<CoreTripleDto>()
        var replaced = false
        for (t in cur.triples) {
            if (t.key == cleanKey || t.label == label.trim()) {
                nextTriples.add(CoreTripleDto(cleanKey, label.trim(), value.trim(), now))
                replaced = true
            } else {
                nextTriples.add(t)
            }
        }
        if (!replaced) {
            nextTriples.add(0, CoreTripleDto(cleanKey, label.trim(), value.trim(), now))
        }
        val nextSummary = if (!summaryPatch.isNullOrBlank()) summaryPatch.trim() else cur.userSummary
        val updated = cur.copy(
            userSummary = nextSummary,
            triples = nextTriples.take(12),
            updatedAt = now
        )
        saveCoreMemory(updated)
        updated
    }

    private fun defaultCoreMemory(): CoreMemoryDto {
        val now = System.currentTimeMillis()
        return CoreMemoryDto(
            relationshipStage = "初次相遇",
            userSummary = "",
            triples = emptyList(),
            updatedAt = now
        )
    }

    fun saveSettings(settings: SettingsDto) = synchronized(lock) {
        putKv("settings", JsonCodec.toJson(settings.copy(hasApiKey = settings.apiKey.isNotBlank())))
    }

    fun getProactiveMeta(): Triple<Int, Long, Pair<String, String>> = synchronized(lock) {
        val streak = getKv("ignored_streak")?.toIntOrNull() ?: 0
        val lastAt = getKv("last_proactive_at")?.toLongOrNull() ?: 0L
        val appPkg = getKv("last_fg_app") ?: ""
        val appLabel = getKv("last_fg_label") ?: "未开启/桌面"
        Triple(streak, lastAt, appPkg to appLabel)
    }

    fun setIgnoredStreak(streak: Int) = synchronized(lock) { putKv("ignored_streak", streak.coerceAtLeast(0).toString()) }
    fun setLastProactiveAt(ts: Long) = synchronized(lock) { putKv("last_proactive_at", ts.toString()) }
    fun setLastForegroundApp(pkg: String, label: String) = synchronized(lock) {
        putKv("last_fg_app", pkg)
        putKv("last_fg_label", label)
    }

    fun getSecretPin(): String = synchronized(lock) { getKv("secret_pin") ?: "0000" }
    fun setSecretPin(pin: String, markCustom: Boolean = true) = synchronized(lock) {
        putKv("secret_pin", pin)
        if (markCustom) putKv("has_custom_pin", "1")
    }

    fun addMessage(msg: MessageDto) = synchronized(lock) {
        val db = dbHelper.writableDatabase
        val cv = ContentValues().apply {
            put("id", msg.id)
            put("role", msg.role)
            put("content", msg.content)
            put("source", msg.source)
            put("mood", msg.mood)
            put("trace_id", msg.traceId)
            put("badges_json", JsonCodec.toJson(msg.badges))
            put("quick_replies_json", JsonCodec.toJson(msg.quickReplies))
            put("created_at", msg.createdAt)
            put("image_url", msg.imageUrl)
            put("visual_summary", msg.visualSummary)
        }
        db.insertWithOnConflict("messages", null, cv, android.database.sqlite.SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getRecentMessages(limit: Int = 50): List<MessageDto> = synchronized(lock) {
        val db = dbHelper.readableDatabase
        val out = ArrayList<MessageDto>()
        val badgeType = object : TypeToken<List<ToolBadgeDto>>() {}.type
        val strType = object : TypeToken<List<String>>() {}.type
        db.query("messages", null, null, null, null, null, "created_at DESC", limit.toString()).use { c ->
            while (c.moveToNext()) {
                val badges: List<ToolBadgeDto> = runCatching {
                    JsonCodec.gson.fromJson<List<ToolBadgeDto>>(c.getString(6), badgeType)
                }.getOrDefault(emptyList())
                val qr: List<String> = runCatching {
                    JsonCodec.gson.fromJson<List<String>>(c.getString(7), strType)
                }.getOrDefault(emptyList())
                out.add(
                    MessageDto(
                        id = c.getString(0),
                        role = c.getString(1),
                        content = c.getString(2),
                        source = c.getString(3),
                        mood = c.getString(4),
                        traceId = c.getString(5),
                        imageUrl = if (c.columnCount > 9) c.getString(9) else null,
                        visualSummary = if (c.columnCount > 10) c.getString(10) else null,
                        badges = badges,
                        quickReplies = qr,
                        createdAt = c.getLong(8)
                    )
                )
            }
        }
        out.reversed()
    }

    private fun cursorToMemory(c: Cursor): MemoryDto {
        val strType = object : TypeToken<List<String>>() {}.type
        val tags: List<String> = runCatching {
            JsonCodec.gson.fromJson<List<String>>(c.getString(14), strType)
        }.getOrDefault(emptyList())
        return MemoryDto(
            id = c.getString(0),
            type = c.getString(1),
            category = c.getString(2),
            content = c.getString(3),
            topicKey = c.getString(4),
            importance = c.getDouble(5),
            valence = c.getDouble(6),
            arousal = c.getDouble(7),
            urgency = c.getDouble(8),
            accessCount = c.getInt(9),
            status = c.getString(10),
            supersededBy = c.getString(11),
            supersedesContent = c.getString(12),
            dueAt = if (c.isNull(13)) null else c.getLong(13),
            tags = tags,
            createdAt = c.getLong(15),
            lastAccessedAt = c.getLong(16)
        )
    }

    fun getAllPublicMemories(limit: Int = 120): List<MemoryDto> = synchronized(lock) {
        val db = dbHelper.readableDatabase
        val out = ArrayList<MemoryDto>()
        db.query(
            "memories", null, "type != 'secret' AND type != 'open_loop'", null,
            null, null, "CASE status WHEN 'active' THEN 0 WHEN 'resolved' THEN 1 ELSE 2 END, created_at DESC",
            limit.toString()
        ).use { c ->
            while (c.moveToNext()) out.add(cursorToMemory(c))
        }
        out
    }

    fun getOpenLoops(includeResolved: Boolean = true): List<MemoryDto> = synchronized(lock) {
        val db = dbHelper.readableDatabase
        val out = ArrayList<MemoryDto>()
        val sel = if (includeResolved) "type = 'open_loop'" else "type = 'open_loop' AND status = 'active'"
        db.query("memories", null, sel, null, null, null, "CASE status WHEN 'active' THEN 0 ELSE 1 END, urgency DESC, created_at DESC").use { c ->
            while (c.moveToNext()) out.add(cursorToMemory(c))
        }
        out
    }

    fun getMemoryById(id: String): MemoryDto? = synchronized(lock) {
        val db = dbHelper.readableDatabase
        db.query("memories", null, "id=?", arrayOf(id), null, null, null).use { c ->
            if (c.moveToFirst()) cursorToMemory(c) else null
        }
    }

    fun saveMemorySmart(
        type: String,
        content: String,
        category: String = "",
        importance: Double = 0.65,
        valence: Double = 0.0,
        arousal: Double = 0.0,
        urgency: Double = 0.5,
        dueAt: Long? = null,
        tags: List<String> = emptyList(),
        topicKeyHint: String = "",
        createdAt: Long = System.currentTimeMillis()
    ): MemorySaveOutcome = synchronized(lock) {
        val cleanContent = content.trim()
        val topicKey = topicKeyHint.ifBlank { MemoryMath.inferTopicKey(cleanContent) }

        // Check active candidates for deduplication & conflict resolution
        if (type != "secret") {
            val db = dbHelper.readableDatabase
            val candidates = ArrayList<MemoryDto>()
            db.query("memories", null, "type != 'secret' AND status = 'active'", null, null, null, "created_at DESC", "80").use { c ->
                while (c.moveToNext()) candidates.add(cursorToMemory(c))
            }
            for (cand in candidates) {
                when (MemoryMath.isNearDuplicateOrConflict(cand, cleanContent, topicKey)) {
                    MemoryMath.MatchKind.DUPLICATE -> {
                        touchMemory(cand.id, createdAt)
                        return MemorySaveOutcome("duplicate", cand.copy(accessCount = cand.accessCount + 1))
                    }
                    MemoryMath.MatchKind.CONFLICT -> {
                        if (type == "semantic") {
                            val newMem = insertMemoryRow(
                                MemoryDto(
                                    id = "mem_${UUID.randomUUID().toString().take(8)}",
                                    type = type,
                                    category = category.ifBlank { cand.category },
                                    content = cleanContent,
                                    topicKey = topicKey,
                                    importance = maxOf(importance, cand.importance, 0.78),
                                    valence = valence,
                                    arousal = arousal,
                                    urgency = urgency,
                                    status = "active",
                                    supersedesContent = cand.content,
                                    dueAt = dueAt,
                                    tags = (tags + cand.tags).distinct().take(6),
                                    createdAt = createdAt,
                                    lastAccessedAt = createdAt
                                )
                            )
                            val wdb = dbHelper.writableDatabase
                            val cv = ContentValues().apply {
                                put("status", "superseded")
                                put("superseded_by", newMem.id)
                            }
                            wdb.update("memories", cv, "id=?", arrayOf(cand.id))
                            return MemorySaveOutcome("superseded", newMem, cand.copy(status = "superseded", supersededBy = newMem.id))
                        }
                    }
                    MemoryMath.MatchKind.NONE -> Unit
                }
            }
        }

        val inserted = insertMemoryRow(
            MemoryDto(
                id = "mem_${UUID.randomUUID().toString().take(8)}",
                type = type,
                category = category,
                content = cleanContent,
                topicKey = topicKey,
                importance = importance.coerceIn(0.1, 1.0),
                valence = valence.coerceIn(-1.0, 1.0),
                arousal = arousal.coerceIn(-1.0, 1.0),
                urgency = urgency.coerceIn(0.05, 1.0),
                status = "active",
                dueAt = dueAt,
                tags = tags.distinct().take(6),
                createdAt = createdAt,
                lastAccessedAt = createdAt
            )
        )
        return MemorySaveOutcome("inserted", inserted)
    }

    private fun insertMemoryRow(mem: MemoryDto): MemoryDto {
        val db = dbHelper.writableDatabase
        val cv = ContentValues().apply {
            put("id", mem.id)
            put("type", mem.type)
            put("category", mem.category)
            put("content", mem.content)
            put("topic_key", mem.topicKey)
            put("importance", mem.importance)
            put("valence", mem.valence)
            put("arousal", mem.arousal)
            put("urgency", mem.urgency)
            put("access_count", mem.accessCount)
            put("status", mem.status)
            put("superseded_by", mem.supersededBy)
            put("supersedes_content", mem.supersedesContent)
            if (mem.dueAt != null) put("due_at", mem.dueAt) else putNull("due_at")
            put("tags_json", JsonCodec.toJson(mem.tags))
            put("created_at", mem.createdAt)
            put("last_accessed_at", mem.lastAccessedAt)
        }
        db.insertWithOnConflict("memories", null, cv, android.database.sqlite.SQLiteDatabase.CONFLICT_REPLACE)

        // Secrets are intentionally NOT indexed into public FTS4 table for hard storage isolation
        if (mem.type != "secret") {
            val fts = ContentValues().apply {
                put("mem_id", mem.id)
                put("tokens", MemoryMath.toFtsDocument(mem.content, mem.tags, mem.topicKey))
            }
            db.insert("memories_fts", null, fts)
        }
        return mem
    }

    fun resolveOpenLoop(idOrQuery: String, outcome: String): MemoryDto? = synchronized(lock) {
        val active = getOpenLoops(includeResolved = false)
        val target = active.find { it.id == idOrQuery }
            ?: active.maxByOrNull {
                MemoryMath.cosineSimilarity(
                    MemoryMath.termFreq(MemoryMath.tokenize(it.content)),
                    MemoryMath.termFreq(MemoryMath.tokenize(idOrQuery))
                )
            }?.takeIf {
                MemoryMath.cosineSimilarity(
                    MemoryMath.termFreq(MemoryMath.tokenize(it.content)),
                    MemoryMath.termFreq(MemoryMath.tokenize(idOrQuery))
                ) >= 0.12 || it.content.contains(idOrQuery)
            }
            ?: return null

        val db = dbHelper.writableDatabase
        val updatedContent = if (outcome.isNotBlank()) "${target.content}（已解决：${outcome}）" else target.content
        val cv = ContentValues().apply {
            put("status", "resolved")
            put("content", updatedContent)
            put("last_accessed_at", System.currentTimeMillis())
        }
        db.update("memories", cv, "id=?", arrayOf(target.id))
        db.delete("memories_fts", "mem_id=?", arrayOf(target.id))
        db.insert("memories_fts", null, ContentValues().apply {
            put("mem_id", target.id)
            put("tokens", MemoryMath.toFtsDocument(updatedContent, target.tags, target.topicKey))
        })
        target.copy(status = "resolved", content = updatedContent)
    }

    fun deleteMemory(id: String) = synchronized(lock) {
        val db = dbHelper.writableDatabase
        db.delete("memories", "id=?", arrayOf(id))
        db.delete("memories_fts", "mem_id=?", arrayOf(id))
    }

    fun updateMemoryContent(id: String, newContent: String): Boolean = synchronized(lock) {
        val clean = newContent.trim()
        if (clean.isEmpty()) return false
        val existing = getMemoryById(id) ?: return false
        val db = dbHelper.writableDatabase
        val nowMs = System.currentTimeMillis()
        val cv = ContentValues().apply {
            put("content", clean)
            put("last_accessed_at", nowMs)
        }
        db.update("memories", cv, "id=?", arrayOf(id))
        db.delete("memories_fts", "mem_id=?", arrayOf(id))
        db.insert("memories_fts", null, ContentValues().apply {
            put("mem_id", id)
            put("tokens", MemoryMath.toFtsDocument(clean, existing.tags, existing.topicKey))
        })
        true
    }

    fun touchMemory(id: String, nowMs: Long = System.currentTimeMillis()) = synchronized(lock) {
        val db = dbHelper.writableDatabase
        db.execSQL(
            "UPDATE memories SET access_count = access_count + 1, last_accessed_at = ? WHERE id = ?",
            arrayOf(nowMs, id)
        )
    }

    /**
     * Hybrid Tri-Factor Retriever:
     * Enforces hard secret-vault isolation at the SQL layer whenever includeSecrets == false.
     */
    fun searchMemories(
        query: String,
        currentValence: Double,
        typeFilter: String? = null,
        includeSecrets: Boolean = false,
        includeInactive: Boolean = true,
        limit: Int = 8,
        bumpAccess: Boolean = false,
        nowMs: Long = System.currentTimeMillis()
    ): MemorySearchResult = synchronized(lock) {
        val db = dbHelper.readableDatabase
        val secretCount = getSecretCountLocked(db)
        val ftsScores = HashMap<String, Double>()
        val ftsQuery = MemoryMath.toFtsQuery(query)
        val queryTokenCount = MemoryMath.tokenize(query).distinct().size.coerceAtLeast(1)

        if (ftsQuery.isNotBlank()) {
            runCatching {
                db.rawQuery(
                    "SELECT mem_id, offsets(memories_fts) FROM memories_fts WHERE memories_fts MATCH ? LIMIT 40",
                    arrayOf(ftsQuery)
                ).use { c ->
                    while (c.moveToNext()) {
                        val memId = c.getString(0)
                        val offsets = c.getString(1) ?: ""
                        val hitTerms = offsets.trim().split(Regex("\\s+")).size / 4
                        val norm = min(1.0, hitTerms.toDouble() / queryTokenCount.toDouble() * 0.9 + 0.18)
                        ftsScores[memId] = maxOf(ftsScores[memId] ?: 0.0, norm)
                    }
                }
            }
        }

        val where = ArrayList<String>()
        val args = ArrayList<String>()
        // Hard privacy boundary at SQL layer
        where.add("type != 'secret'")
        if (!typeFilter.isNullOrBlank()) {
            where.add("type = ?")
            args.add(typeFilter)
        }
        if (!includeInactive) {
            where.add("status = 'active'")
        }

        val candidates = ArrayList<MemoryDto>()
        db.query("memories", null, where.joinToString(" AND "), args.toTypedArray(), null, null, "created_at DESC", "120").use { c ->
            while (c.moveToNext()) candidates.add(cursorToMemory(c))
        }

        if (includeSecrets) {
            // Only permitted for explicit Brain Inspector audit view or unlocked vault
            db.query("secrets", null, null, null, null, null, "created_at DESC", "30").use { c ->
                while (c.moveToNext()) {
                    candidates.add(
                        MemoryDto(
                            id = c.getString(0),
                            type = "secret",
                            category = "vault",
                            content = c.getString(1),
                            importance = 0.95,
                            status = "active",
                            tags = listOf("私密树洞", "默认硬隔离"),
                            createdAt = c.getLong(3),
                            lastAccessedAt = c.getLong(3)
                        )
                    )
                }
            }
        }

        val queryTf = MemoryMath.termFreq(MemoryMath.tokenize(query))
        val scored = candidates.map { mem ->
            MemoryMath.scoreCandidate(
                memory = mem,
                queryTf = queryTf,
                queryRaw = query.trim(),
                ftsNormalized = ftsScores[mem.id] ?: 0.0,
                currentValence = currentValence,
                nowMs = nowMs
            )
        }.filter {
            query.isBlank() || it.relevance >= 0.08 || it.totalScore >= 0.36
        }.sortedByDescending { it.totalScore }.take(limit)

        if (bumpAccess) {
            for (hit in scored) {
                if (hit.memory.type != "secret") touchMemory(hit.memory.id, nowMs)
            }
        }

        MemorySearchResult(
            hits = scored,
            excludedSecretsCount = if (includeSecrets) 0 else secretCount
        )
    }

    private fun getSecretCountLocked(db: android.database.sqlite.SQLiteDatabase): Int {
        db.rawQuery("SELECT COUNT(*) FROM secrets", null).use { c ->
            return if (c.moveToFirst()) c.getInt(0) else 0
        }
    }

    fun getSecretCount(): Int = synchronized(lock) { getSecretCountLocked(dbHelper.readableDatabase) }

    fun saveSecret(content: String, reply: String): SecretDto = synchronized(lock) {
        val secret = SecretDto(
            id = "sec_${UUID.randomUUID().toString().take(8)}",
            content = content.trim(),
            reply = reply.trim(),
            createdAt = System.currentTimeMillis()
        )
        dbHelper.writableDatabase.insert("secrets", null, ContentValues().apply {
            put("id", secret.id)
            put("content", secret.content)
            put("reply", secret.reply)
            put("created_at", secret.createdAt)
        })
        secret
    }

    fun getSecrets(): List<SecretDto> = synchronized(lock) {
        val out = ArrayList<SecretDto>()
        dbHelper.readableDatabase.query("secrets", null, null, null, null, null, "created_at DESC").use { c ->
            while (c.moveToNext()) {
                out.add(SecretDto(c.getString(0), c.getString(1), c.getString(2), c.getLong(3)))
            }
        }
        out
    }

    fun addJournalEntry(entry: JournalEntryDto) = synchronized(lock) {
        dbHelper.writableDatabase.insertWithOnConflict("journal", null, ContentValues().apply {
            put("id", entry.id)
            put("time_label", entry.timeLabel)
            put("mood_label", entry.moodLabel)
            put("activity", entry.activity)
            put("note", entry.note)
            put("created_at", entry.createdAt)
        }, android.database.sqlite.SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun getJournal(limit: Int = 25): List<JournalEntryDto> = synchronized(lock) {
        val out = ArrayList<JournalEntryDto>()
        dbHelper.readableDatabase.query("journal", null, null, null, null, null, "created_at DESC", limit.toString()).use { c ->
            while (c.moveToNext()) {
                out.add(JournalEntryDto(c.getString(0), c.getString(1), c.getString(2), c.getString(3), c.getString(4), c.getLong(5)))
            }
        }
        out
    }

    fun saveTrace(trace: TraceDto) = synchronized(lock) {
        val db = dbHelper.writableDatabase
        db.insertWithOnConflict("traces", null, ContentValues().apply {
            put("id", trace.id)
            put("kind", trace.kind)
            put("started_at", trace.startedAt)
            put("payload_json", JsonCodec.toJson(trace))
        }, android.database.sqlite.SQLiteDatabase.CONFLICT_REPLACE)
        db.execSQL("DELETE FROM traces WHERE id NOT IN (SELECT id FROM traces ORDER BY started_at DESC LIMIT 40)")
    }

    fun getTraces(limit: Int = 30): List<TraceDto> = synchronized(lock) {
        val out = ArrayList<TraceDto>()
        dbHelper.readableDatabase.query("traces", arrayOf("payload_json"), null, null, null, null, "started_at DESC", limit.toString()).use { c ->
            while (c.moveToNext()) {
                runCatching { JsonCodec.gson.fromJson(c.getString(0), TraceDto::class.java) }.getOrNull()?.let { out.add(it) }
            }
        }
        out
    }

    fun saveProactiveEval(eval: ProactiveEvalDto) = synchronized(lock) {
        val db = dbHelper.writableDatabase
        db.insertWithOnConflict("proactive_evals", null, ContentValues().apply {
            put("id", eval.id)
            put("timestamp", eval.timestamp)
            put("payload_json", JsonCodec.toJson(eval))
        }, android.database.sqlite.SQLiteDatabase.CONFLICT_REPLACE)
        db.execSQL("DELETE FROM proactive_evals WHERE id NOT IN (SELECT id FROM proactive_evals ORDER BY timestamp DESC LIMIT 20)")
    }

    fun getProactiveEvals(limit: Int = 12): List<ProactiveEvalDto> = synchronized(lock) {
        val out = ArrayList<ProactiveEvalDto>()
        dbHelper.readableDatabase.query("proactive_evals", arrayOf("payload_json"), null, null, null, null, "timestamp DESC", limit.toString()).use { c ->
            while (c.moveToNext()) {
                runCatching { JsonCodec.gson.fromJson(c.getString(0), ProactiveEvalDto::class.java) }.getOrNull()?.let { out.add(it) }
            }
        }
        out
    }

    fun resetDemoDataKeepKey() = synchronized(lock) {
        val savedSettings = getSettings()
        val db = dbHelper.writableDatabase
        for (tbl in listOf("kv_store", "messages", "memories", "memories_fts", "secrets", "journal", "traces", "proactive_evals")) {
            db.delete(tbl, null, null)
        }
        saveSettings(savedSettings)
        seedFreshFirstMeet()
    }

    fun loadDemoArchiveKeepKey() = synchronized(lock) {
        val savedSettings = getSettings()
        val db = dbHelper.writableDatabase
        for (tbl in listOf("kv_store", "messages", "memories", "memories_fts", "secrets", "journal", "traces", "proactive_evals")) {
            db.delete(tbl, null, null)
        }
        saveSettings(savedSettings)
        seedInitialData()
        putKv("onboarded", "1")
        putKv("has_custom_pin", "1")
    }

    private fun seedFreshFirstMeet() {
        val now = System.currentTimeMillis()
        val todayStr = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.CHINA).format(java.util.Date(now))
        savePersona(Catalog.personaPresets.first().persona.copy(name = "麻薯", userNickname = "", updatedAt = now))
        saveAffect(
            AffectDto(
                mood = "sleepy",
                valence = 0.25,
                arousal = -0.05,
                affinity = 12.0,
                energy = 92.0,
                hunger = 85.0,
                lastReason = "刚来到温暖小屋",
                updatedAt = now,
                trajectory = listOf(AffectPointDto(now, 0.25, -0.05, "sleepy", "初次相遇前在毛毯里打盹"))
            )
        )
        saveRoom(RoomDto(theme = "sunset", outfit = "classic_cream", placedGifts = emptyList(), companionDays = 1, metDate = todayStr))
        saveCoreMemory(defaultCoreMemory())
        setSecretPin("0000", markCustom = false)
        setIgnoredStreak(0)
        setLastProactiveAt(0L)
        putKv("onboarded", "0")
        putKv("seeded", "1")
    }

    fun completeOnboarding(userNicknameRaw: String, petNameRaw: String, recentState: String) = synchronized(lock) {
        val now = System.currentTimeMillis()
        val userNick = userNicknameRaw.trim().ifBlank { "朋友" }
        val petName = petNameRaw.trim().ifBlank { "麻薯" }
        val todayStr = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.CHINA).format(java.util.Date(now))
        val timeStr = java.text.SimpleDateFormat("HH:mm", java.util.Locale.CHINA).format(java.util.Date(now))

        val (firstGreeting, stateVal, summary, qr) = when (recentState) {
            "busy" -> listOf(
                "辛苦啦${userNick}，在我这儿可以先歇口气～",
                "最近忙到飞起，想有个地方放松喘口气",
                "${userNick}最近忙到飞起，${petName}会留着暖灯陪你慢慢放松。",
                "抱抱我|你在干嘛呀|好累呀"
            )
            "low" -> listOf(
                "抱抱${userNick}，不开心的时候我一直都在。",
                "最近心情有点低落，需要温柔安静的陪伴",
                "${userNick}最近有点低落，${petName}会安安静静陪在身边。",
                "抱抱|陪我待会儿|有你真好"
            )
            else -> listOf(
                "好开心认识你呀，${userNick}！",
                "想找人随时说说话，分享日常小事",
                "${userNick}想找人说说话，${petName}会把你说的每件小事记在心上。",
                "你在干嘛呀|摸摸头|今天超开心"
            )
        }

        val db = dbHelper.writableDatabase
        for (tbl in listOf("messages", "memories", "memories_fts", "secrets", "journal", "traces", "proactive_evals")) {
            db.delete(tbl, null, null)
        }

        savePersona(Catalog.personaPresets.first().persona.copy(name = petName, userNickname = userNick, updatedAt = now))
        saveAffect(
            AffectDto(
                mood = "happy",
                valence = 0.48,
                arousal = 0.22,
                affinity = 16.0,
                energy = 92.0,
                hunger = 85.0,
                lastReason = "与${userNick}初次相遇",
                updatedAt = now,
                trajectory = listOf(AffectPointDto(now, 0.48, 0.22, "happy", "认识了${userNick}"))
            )
        )
        saveRoom(RoomDto(theme = "sunset", outfit = "classic_cream", placedGifts = emptyList(), companionDays = 1, metDate = todayStr))
        saveCoreMemory(
            CoreMemoryDto(
                relationshipStage = "初次相遇",
                userSummary = summary,
                triples = listOf(CoreTripleDto("recent_state", "最近状态", stateVal, now)),
                updatedAt = now
            )
        )
        saveMemorySmart(
            type = "milestone",
            category = "milestone",
            content = "我们相遇的那天：你点亮了小屋的暖灯，给我起名叫「${petName}」，从第 1 天起我们住在同一间小屋啦",
            importance = 0.96,
            valence = 0.88,
            arousal = 0.42,
            tags = listOf("初次相遇"),
            createdAt = now
        )
        addJournalEntry(
            JournalEntryDto(
                id = "j_first_meet",
                timeLabel = timeStr,
                moodLabel = "小雀跃",
                activity = "我们相遇的那天",
                note = "第一次在暖灯下见到${userNick}，偷偷在手账本的第一页写下了你的名字。",
                createdAt = now
            )
        )
        addMessage(
            MessageDto(
                id = "msg_first_meet",
                role = "assistant",
                content = firstGreeting,
                source = "room",
                mood = "happy",
                quickReplies = qr.split("|"),
                createdAt = now
            )
        )
        putKv("onboarded", "1")
        putKv("seeded", "1")
    }

    private fun seedInitialData() {
        val now = System.currentTimeMillis()
        val hour = 3_600_000L
        val day = 24 * hour

        savePersona(Catalog.personaPresets.first().persona.copy(userNickname = "阿眠", updatedAt = now - 2 * day))
        saveAffect(
            AffectDto(
                mood = "idle",
                valence = 0.34,
                arousal = 0.08,
                affinity = 42.0,
                energy = 86.0,
                hunger = 74.0,
                lastReason = "正倚在窗边等你回来",
                updatedAt = now,
                trajectory = listOf(
                    AffectPointDto(now - 6 * hour, 0.22, -0.15, "sleepy", "午后阳光有点困"),
                    AffectPointDto(now - 3 * hour, 0.56, 0.32, "happy", "收到阿眠送的复古掌机"),
                    AffectPointDto(now - 1 * hour, 0.34, 0.08, "idle", "窗边等晚霞")
                )
            )
        )
        saveRoom(RoomDto(theme = "sunset", outfit = "classic_cream", placedGifts = listOf("retro_console"), companionDays = 12, metDate = "2026-12-06"))
        saveCoreMemory(
            CoreMemoryDto(
                relationshipStage = "渐渐熟络",
                userSummary = "喜欢傍晚橘粉晚霞与雨夜暖灯；习惯和麻薯分享日常心愿与疲惫时刻。",
                triples = listOf(
                    CoreTripleDto("drink_preference", "饮品偏好", "平时习惯喝冰美式提神", now),
                    CoreTripleDto("comfort_scene", "偏爱氛围", "雨夜暖黄台灯与轻柔白噪音", now)
                ),
                updatedAt = now
            )
        )
        setSecretPin("0000", markCustom = true)
        setIgnoredStreak(0)
        setLastProactiveAt(0L)

        // Seed curated memories showcasing semantic facts, milestones, and conflict-ready preference
        saveMemorySmart(
            type = "milestone",
            category = "milestone",
            content = "初次在暖光窗边相遇，阿眠帮我取名叫「麻薯」，约定一起把日常小事存进手账。",
            importance = 0.96,
            valence = 0.85,
            arousal = 0.50,
            tags = listOf("初次相遇", "里程碑"),
            createdAt = now - 12 * day
        )
        saveMemorySmart(
            type = "semantic",
            category = "preference",
            content = "阿眠平时习惯喝冰美式提神，下午写代码时最常点。",
            topicKeyHint = "drink_preference",
            importance = 0.72,
            valence = 0.15,
            tags = listOf("咖啡", "饮品偏好"),
            createdAt = now - 5 * day
        )
        saveMemorySmart(
            type = "episodic",
            category = "memory",
            content = "上次雨夜一起听了一整张老歌歌单，把暖黄台灯调暗了一格，聊到凌晨还舍不得睡。",
            importance = 0.84,
            valence = 0.62,
            arousal = -0.25,
            tags = listOf("雨夜", "老歌", "回忆"),
            createdAt = now - 3 * day
        )
        saveMemorySmart(
            type = "episodic",
            category = "gift",
            content = "阿眠送了一台粉桃色复古掌机，已经摆在小屋左前方地毯上，说好有空一起开黑。",
            importance = 0.80,
            valence = 0.78,
            arousal = 0.42,
            tags = listOf("礼物", "复古掌机"),
            createdAt = now - 4 * hour
        )

        // Seed active open loops for ProactiveEngine
        saveMemorySmart(
            type = "open_loop",
            category = "promise",
            content = "约定这周末去打卡新开的草莓舒芙蕾甜品店，还要拍照给我看。",
            topicKeyHint = "dessert_plan",
            importance = 0.86,
            valence = 0.65,
            urgency = 0.72,
            dueAt = now + 18 * hour,
            tags = listOf("约定", "周末", "草莓舒芙蕾"),
            createdAt = now - 20 * hour
        )
        saveMemorySmart(
            type = "open_loop",
            category = "vent",
            content = "吐槽早高峰挤地铁太崩溃，站了一路脚都酸了。",
            topicKeyHint = "commute",
            importance = 0.68,
            valence = -0.52,
            urgency = 0.58,
            dueAt = now + 6 * hour,
            tags = listOf("吐槽", "早高峰", "地铁"),
            createdAt = now - 10 * hour
        )
        saveMemorySmart(
            type = "open_loop",
            category = "issue",
            content = "换季晚上总容易失眠醒来、肩膀也有点僵硬，还没找到好办法。",
            topicKeyHint = "sleep_health",
            importance = 0.82,
            valence = -0.45,
            urgency = 0.76,
            dueAt = now - 30 * 60_000L, // slightly due for rich proactive demo
            tags = listOf("失眠", "换季", "睡眠"),
            createdAt = now - 28 * hour
        )

        // Seed 1 secret in isolated table so SQL-layer exclusion can be verified immediately
        saveSecret(
            content = "其实有时候一个人走在回家的路上，会偷偷希望有盏灯专门为我留着，不想在别人面前显得脆弱。",
            reply = "嘘，阿眠的这个心事我锁进树洞最深处啦。以后不管多晚回来，只要点亮屏幕，窗边的暖灯和我都会一直在的。"
        )

        // Seed autonomous journal
        addJournalEntry(JournalEntryDto("j_1", "09:30", "慵懒", "晒太阳伸懒腰", "踩着晨光在地毯上翻了两个滚，把复古掌机摆得端端正正。", now - 10 * hour))
        addJournalEntry(JournalEntryDto("j_2", "14:20", "期待", "偷偷研究甜品图鉴", "记着阿眠周末想吃草莓舒芙蕾，先帮你盯紧哪家奶油最软乎。", now - 5 * hour))
        addJournalEntry(JournalEntryDto("j_3", "18:45", "暖融融", "窗边等晚霞", "把今天落日最橘的那一分钟留住了，等你忙完回来一起看。", now - 1 * hour))

        // Seed welcome message
        addMessage(
            MessageDto(
                id = "msg_welcome",
                role = "assistant",
                content = "阿眠回来啦！今天过得怎么样？刚才我一直在窗边看晚霞呢，你送的复古掌机摆在地毯上超好看～",
                source = "room",
                mood = "idle",
                quickReplies = listOf("你个小傻子", "今天加班好累，陪我看剧吧", "你记着我爱喝什么咖啡吗？"),
                createdAt = now - 2 * 60_000L
            )
        )

        putKv("onboarded", "1")
        putKv("seeded", "1")
    }
}
