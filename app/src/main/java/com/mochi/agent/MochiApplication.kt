package com.mochi.agent

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import androidx.core.app.NotificationCompat
import com.mochi.agent.core.AppRuntime

class MochiApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        createNotificationChannels()
        val runtime = AppRuntime.get(this)
        // Fallback system notification when ProactiveEngine fires while desktop pet overlay is closed
        runtime.proactiveDeliveryHook = { eval, msg ->
            if (!runtime.overlayState.running) {
                showProactiveNotification(msg.content, eval.deliveryMode)
            }
        }
    }

    private fun createNotificationChannels() {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        val petChannel = NotificationChannel(
            CHANNEL_PET,
            getString(R.string.channel_pet_name),
            NotificationManager.IMPORTANCE_LOW
        ).apply {
            description = getString(R.string.channel_pet_desc)
            setShowBadge(false)
        }
        val proactiveChannel = NotificationChannel(
            CHANNEL_PROACTIVE,
            getString(R.string.channel_proactive_name),
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = getString(R.string.channel_proactive_desc)
        }
        nm.createNotificationChannel(petChannel)
        nm.createNotificationChannel(proactiveChannel)
    }

    private fun showProactiveNotification(text: String, mode: String) {
        val nm = getSystemService(NotificationManager::class.java) ?: return
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        }
        val pi = PendingIntent.getActivity(this, 102, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notif = NotificationCompat.Builder(this, CHANNEL_PROACTIVE)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("麻薯悄悄探头关心你")
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setSubText(mode)
            .setAutoCancel(true)
            .setContentIntent(pi)
            .build()
        runCatching { nm.notify(2002, notif) }
    }

    companion object {
        const val CHANNEL_PET = "mochi_pet_foreground"
        const val CHANNEL_PROACTIVE = "mochi_proactive_care"
    }
}
