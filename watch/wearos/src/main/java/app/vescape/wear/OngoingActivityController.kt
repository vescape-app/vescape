package app.vescape.wear

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status

internal data class OngoingNotice(val id: Int, val channelId: String, val channelName: String, val channelDescription: String)

private val MIRROR_NOTICE = OngoingNotice(
    id = 71,
    channelId = "vescape_watch_mirror",
    channelName = "Vescape mirror",
    channelDescription = "Keeps the Vescape watch mirror available during a ride.",
)

internal val STANDALONE_NOTICE = OngoingNotice(
    id = 72,
    channelId = "vescape_standalone_ride",
    channelName = "Ride without phone",
    channelDescription = "Shows while the watch is connected to a Board on its own.",
)

internal fun ongoingNotification(
    context: Context,
    notice: OngoingNotice,
    text: String,
    action: NotificationCompat.Action? = null,
): Notification {
    val channel = NotificationChannel(notice.channelId, notice.channelName, NotificationManager.IMPORTANCE_LOW)
        .apply { description = notice.channelDescription }
    context.getSystemService(NotificationManager::class.java).createNotificationChannel(channel)

    val touchIntent = PendingIntent.getActivity(
        context,
        0,
        Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        },
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )
    val builder = NotificationCompat.Builder(context, notice.channelId)
        .setSmallIcon(R.drawable.ic_vescape_notification)
        .setContentTitle("Vescape")
        .setContentText(text)
        .setCategory(NotificationCompat.CATEGORY_WORKOUT)
        .setContentIntent(touchIntent)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setLocalOnly(true)
    action?.let(builder::addAction)

    OngoingActivity.Builder(context, notice.id, builder)
        .setStaticIcon(R.drawable.ic_vescape_notification)
        .setTouchIntent(touchIntent)
        .setStatus(Status.Builder().addTemplate(text).build())
        .build()
        .apply(context)
    return builder.build()
}

class OngoingActivityController(private val context: Context) {
    fun start() {
        if (!canPostNotifications()) return
        // intentional-suppression: activity failure is recorded by onFailure
        runCatching {
            NotificationManagerCompat.from(context)
                .notify(MIRROR_NOTICE.id, ongoingNotification(context, MIRROR_NOTICE, "Telemetry mirror active"))
        }.onFailure {
            WatchDiagnostics.recordNotificationFailure()
        }
    }

    fun stop() {
        NotificationManagerCompat.from(context).cancel(MIRROR_NOTICE.id)
    }

    fun canPostNotifications(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
}
