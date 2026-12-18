package com.mochi.agent.core

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper

class MochiDatabase(context: Context) : SQLiteOpenHelper(context, DB_NAME, null, DB_VERSION) {

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE kv_store (
                k TEXT PRIMARY KEY,
                v TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE messages (
                id TEXT PRIMARY KEY,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                source TEXT NOT NULL,
                mood TEXT,
                trace_id TEXT,
                badges_json TEXT NOT NULL DEFAULT '[]',
                quick_replies_json TEXT NOT NULL DEFAULT '[]',
                created_at INTEGER NOT NULL,
                image_url TEXT,
                visual_summary TEXT
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_messages_created ON messages(created_at DESC)")

        db.execSQL(
            """
            CREATE TABLE memories (
                id TEXT PRIMARY KEY,
                type TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT '',
                content TEXT NOT NULL,
                topic_key TEXT NOT NULL DEFAULT '',
                importance REAL NOT NULL DEFAULT 0.6,
                valence REAL NOT NULL DEFAULT 0.0,
                arousal REAL NOT NULL DEFAULT 0.0,
                urgency REAL NOT NULL DEFAULT 0.5,
                access_count INTEGER NOT NULL DEFAULT 1,
                status TEXT NOT NULL DEFAULT 'active',
                superseded_by TEXT,
                supersedes_content TEXT,
                due_at INTEGER,
                tags_json TEXT NOT NULL DEFAULT '[]',
                created_at INTEGER NOT NULL,
                last_accessed_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_memories_type_status ON memories(type, status)")

        // FTS4 is universally bundled across all Android stock SQLite builds (API 24-35)
        db.execSQL(
            """
            CREATE VIRTUAL TABLE memories_fts USING fts4(
                mem_id,
                tokens,
                tokenize=simple
            )
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE secrets (
                id TEXT PRIMARY KEY,
                content TEXT NOT NULL,
                reply TEXT NOT NULL,
                created_at INTEGER NOT NULL
            )
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE journal (
                id TEXT PRIMARY KEY,
                time_label TEXT NOT NULL,
                mood_label TEXT NOT NULL,
                activity TEXT NOT NULL,
                note TEXT NOT NULL,
                created_at INTEGER NOT NULL
            )
            """.trimIndent()
        )

        db.execSQL(
            """
            CREATE TABLE traces (
                id TEXT PRIMARY KEY,
                kind TEXT NOT NULL,
                started_at INTEGER NOT NULL,
                payload_json TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX idx_traces_started ON traces(started_at DESC)")

        db.execSQL(
            """
            CREATE TABLE proactive_evals (
                id TEXT PRIMARY KEY,
                timestamp INTEGER NOT NULL,
                payload_json TEXT NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        for (tbl in listOf("kv_store", "messages", "memories", "memories_fts", "secrets", "journal", "traces", "proactive_evals")) {
            db.execSQL("DROP TABLE IF EXISTS $tbl")
        }
        onCreate(db)
    }

    companion object {
        private const val DB_NAME = "mochi_agent_v1.db"
        private const val DB_VERSION = 2
    }
}
