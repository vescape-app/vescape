package app.vescape.wear

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat

private const val PREFERENCES = "standalone-permissions"
private const val LOCATION_ASKED = "locationAsked"

internal fun permissionsToAsk(
    board: List<String>,
    location: List<String>,
    boardGranted: Boolean,
    locationGranted: Boolean,
    locationAsked: Boolean,
): List<String> {
    val required = if (boardGranted) emptyList() else board
    val optional = if (locationGranted || locationAsked) emptyList() else location
    return (required + optional).distinct()
}

internal object StandalonePermissions {
    private val location = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)

    val board: List<String> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        listOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
    } else {
        listOf(Manifest.permission.ACCESS_FINE_LOCATION)
    }

    fun boardGranted(context: Context): Boolean = board.all { granted(context, it) }

    fun locationGranted(context: Context): Boolean = granted(context, Manifest.permission.ACCESS_FINE_LOCATION)

    fun takeAsk(context: Context): Array<String> {
        val preferences = context.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
        val ask = permissionsToAsk(
            board = board,
            location = location,
            boardGranted = boardGranted(context),
            locationGranted = locationGranted(context),
            locationAsked = preferences.getBoolean(LOCATION_ASKED, false),
        )
        if (ask.any(location::contains)) preferences.edit().putBoolean(LOCATION_ASKED, true).apply()
        return ask.filterNot { granted(context, it) }.toTypedArray()
    }

    private fun granted(context: Context, permission: String): Boolean =
        ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED
}
