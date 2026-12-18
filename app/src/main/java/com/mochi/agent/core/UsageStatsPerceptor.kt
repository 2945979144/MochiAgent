package com.mochi.agent.core

import android.app.AppOpsManager
import android.app.usage.UsageStatsManager
import android.content.Context
import android.os.Build
import android.os.Process

class UsageStatsPerceptor(private val context: Context) {
    private var lastPkg: String = ""
    private var enteredAt: Long = System.currentTimeMillis()

    fun hasPermission(): Boolean {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return false
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
        }
        return mode == AppOpsManager.MODE_ALLOWED
    }

    fun readCurrentForegroundApp(): Pair<String, Int> {
        if (!hasPermission()) return "" to 0
        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return "" to 0
        val now = System.currentTimeMillis()
        val stats = runCatching { usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, now - 10 * 60_000L, now) }.getOrNull()
        val recent = stats?.maxByOrNull { it.lastTimeUsed }?.takeIf { now - it.lastTimeUsed < 15 * 60_000L } ?: return "" to 0
        val pkg = recent.packageName ?: return "" to 0
        if (pkg != lastPkg) {
            lastPkg = pkg
            enteredAt = now
        }
        val mins = ((now - enteredAt) / 60_000L).toInt().coerceAtLeast(1)
        return pkg to mins
    }
}
