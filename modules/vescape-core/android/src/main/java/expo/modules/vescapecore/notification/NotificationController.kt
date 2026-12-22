package expo.modules.vescapecore.notification

import expo.modules.vescapecore.R

import expo.modules.vescapecore.service.VESC_SESSION_TAG
import expo.modules.vescapecore.telemetry.UnitPresentation

import android.app.ActivityManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.util.Log
import androidx.core.app.NotificationCompat

internal class NotificationController(
    private val service: Service,
    private val serviceClass: Class<*>,
    private val channelId: String,
    private val notificationId: Int,
    private val stopAction: String,
    private val connectAction: String,
    private val disconnectAction: String,
) {
    fun createChannel() {
        val channel = NotificationChannel(
            channelId,
            "VESC Board Monitoring",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "Shows while monitoring board and GPS data"
            setSound(null, null)
            enableVibration(false)
            setShowBadge(false)
        }
        service.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
    }

    fun show(
        text: String,
        deviceName: String?,
        shortCriticalText: String?,
        batteryPercent: Int? = null,
        sessionActive: Boolean = false,
        canConnect: Boolean = false,
    ) {
        service.getSystemService(NotificationManager::class.java)
            .notify(
                notificationId,
                build(text, deviceName, shortCriticalText, batteryPercent, sessionActive, canConnect),
            )
    }

    fun isShowing(): Boolean =
        service.getSystemService(NotificationManager::class.java).activeNotifications.any { it.id == notificationId }

    fun cancel() {
        service.getSystemService(NotificationManager::class.java).cancel(notificationId)
    }

    fun build(
        text: String,
        deviceName: String?,
        shortCriticalText: String?,
        batteryPercent: Int? = null,
        sessionActive: Boolean = false,
        canConnect: Boolean = false,
    ): Notification {
        val title = deviceName ?: "VESC"
        return NotificationCompat.Builder(service, channelId)
            .setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(R.drawable.ic_vesc_notification)
            .setContentIntent(buildOpenAppIntent())
            .setOngoing(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setRequestPromotedOngoing(true)
            .setShortCriticalText(shortCriticalText ?: UnitPresentation.DASH)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .apply {
                if (batteryPercent != null) {
                    setProgress(100, batteryPercent.coerceIn(0, 100), false)
                } else {
                    setProgress(0, 0, false)
                }
                when {
                    sessionActive -> addAction(
                        android.R.drawable.ic_menu_close_clear_cancel,
                        "Disconnect",
                        buildServiceActionIntent(REQUEST_DISCONNECT, disconnectAction),
                    )
                    canConnect -> addAction(
                        android.R.drawable.ic_menu_send,
                        "Connect",
                        buildServiceActionIntent(REQUEST_CONNECT, connectAction),
                    )
                }
            }
            .addAction(
                android.R.drawable.ic_menu_close_clear_cancel,
                "Exit",
                buildServiceActionIntent(REQUEST_EXIT, stopAction),
            )
            .build()
            .apply {
                flags = flags or Notification.FLAG_ONGOING_EVENT or Notification.FLAG_NO_CLEAR
            }
    }

    fun closeAppTask() {
        closeAppTask(service)
    }

    companion object {
        private const val REQUEST_EXIT = 1
        private const val REQUEST_DISCONNECT = 2
        private const val REQUEST_CONNECT = 3

        fun closeAppTask(context: Context) {
            try {
                context.getSystemService(ActivityManager::class.java)
                    ?.appTasks
                    ?.forEach { it.finishAndRemoveTask() }
            } catch (e: Exception) {
                Log.w(VESC_SESSION_TAG, "App task cleanup failed: ${e.message}")
            }
        }
    }

    private fun buildServiceActionIntent(requestCode: Int, action: String): PendingIntent {
        val intent = Intent(service, serviceClass).apply { this.action = action }
        return PendingIntent.getService(
            service,
            requestCode,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }

    private fun buildOpenAppIntent(): PendingIntent {
        val intent = service.packageManager.getLaunchIntentForPackage(service.packageName) ?: Intent()
        return PendingIntent.getActivity(
            service,
            0,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }
}
