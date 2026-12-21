package expo.modules.vescapecore.service

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import expo.modules.vescapecore.diagnostics.UnexpectedNativeError
import expo.modules.vescapecore.riderprofiles.RiderStatsSender

/**
 * @parity /modules/vescape-core/ios/connection/VescapeLaunchSubscriber.swift
 */
class AutoConnectProvider : ContentProvider() {
    override fun onCreate(): Boolean {
        context?.applicationContext?.let { app ->
            try {
                RiderStatsSender.get(app).foreground()
                BoardSessionHost.reloadTelemetrySettings(app)
                BoardSessionHost.autoConnectSelectedBoard(app)
                BoardSessionHost.autoConnectAccessories(app)
                CompanionPresence.refreshForSelectedBoard(app)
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
