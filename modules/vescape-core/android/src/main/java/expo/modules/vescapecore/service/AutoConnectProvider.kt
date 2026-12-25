package expo.modules.vescapecore.service

import android.app.Activity
import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.net.Uri
import android.os.Bundle
import androidx.annotation.MainThread
import expo.modules.vescapecore.diagnostics.UnexpectedNativeError
import expo.modules.vescapecore.riderprofiles.RiderStatsSender
import expo.modules.vescapecore.telemetry.ExternalChunkIngest
import expo.modules.vescapecore.watch.WatchBatchAckSender
import expo.modules.vescapecore.watch.WatchBatchReceiver
import expo.modules.vescapecore.watch.WatchSessionMessages
import expo.modules.vescapecore.watch.WatchStandaloneConfigPusher

/**
 * @parity /modules/vescape-core/ios/connection/VescapeLaunchSubscriber.swift
 */
class AutoConnectProvider : ContentProvider() {
    override fun onCreate(): Boolean {
        context?.applicationContext?.let { app ->
            try {
                BoardConnects.get(app)
                RiderStatsSender.get(app).foreground()
                BoardSessionHost.reloadTelemetrySettings(app)
                WatchBatchAckSender.install(app)
                WatchBatchReceiver.sweepIncomingTempFiles(app)
                ExternalChunkIngest.start(app)
                WatchBatchAckSender.flushPending(app)
                WatchStandaloneConfigPusher.push(app)
                WatchSessionMessages.replayStored(app)
                BoardSessionHost.autoConnectAccessories(app)
                CompanionPresence.refreshForSelectedBoard(app)
                CompanionPresenceScan.rearmWhenBluetoothReturns(app)
                (app as? Application)?.registerActivityLifecycleCallbacks(AppVisibility(app))
            } catch (error: Exception) {
                UnexpectedNativeError.report("auto_connect_provider_create", "startup", error)
            }
        }
        return true
    }

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?,
    ): Cursor? = null

    override fun getType(uri: Uri): String? = null

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

    override fun update(
        uri: Uri,
        values: ContentValues?,
        selection: String?,
        selectionArgs: Array<out String>?,
    ): Int = 0
}

/** @parity /modules/vescape-core/ios/connection/VescapeLaunchSubscriber.swift `AppVisibility` */
internal class AppVisibility(private val app: Context) : Application.ActivityLifecycleCallbacks {
    private var startedActivities = 0

    @MainThread
    override fun onActivityStarted(activity: Activity) {
        startedActivities += 1
        CompanionRestartGate.clear(app)
        if (BoardSessionHost.appVisible) return
        BoardSessionHost.setAppVisible(app, true)
    }

    @MainThread
    override fun onActivityResumed(activity: Activity) = BoardConnects.get(app).appResumed()

    @MainThread
    override fun onActivityStopped(activity: Activity) {
        startedActivities -= 1
        if (startedActivities > 0 || activity.isChangingConfigurations) return
        BoardSessionHost.setAppVisible(app, false)
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit
}
