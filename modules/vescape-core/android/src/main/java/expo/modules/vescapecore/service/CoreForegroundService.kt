package expo.modules.vescapecore.service

import android.annotation.SuppressLint
import android.app.Service
import android.content.Intent
import android.os.IBinder
import expo.modules.vescapecore.accessory.AccessorySessionManager
import expo.modules.vescapecore.connection.BoardSessionController
import expo.modules.vescapecore.externalbattery.ExternalBatterySessionManager
import expo.modules.vescapecore.recording.RecordingStorageFailure

@SuppressLint("MissingPermission")
class CoreForegroundService : Service() {
    internal lateinit var controller: BoardSessionController
        private set

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        RecordingStorageFailure.initialize(applicationContext)
        controller = BoardSessionController(this)
        BoardSessionHost.attach(this)
        controller.onCreate()
        ExternalBatterySessionManager.load(applicationContext)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_START_SESSION -> controller.consumePendingStart()
            ACTION_STOP_SESSION -> controller.consumePendingStop()
            ACTION_EXIT_FROM_NOTIFICATION -> controller.exitFromNotification()
            ACTION_CONNECT_FROM_NOTIFICATION -> controller.connectSelectedBoardFromNotification()
            ACTION_DISCONNECT_FROM_NOTIFICATION -> controller.disconnectFromNotification()
            ACTION_START_GPS_MONITORING -> controller.consumePendingGpsStart()
            ACTION_STOP_GPS_MONITORING -> controller.stopGpsMonitoring()
            ACTION_START_RIDE_TOGETHER_OBSERVE -> controller.consumePendingRideTogetherObserve()
            ACTION_AUTO_CONNECT_SELECTED_BOARD -> {
                controller.promoteConnectedDeviceForeground()
                controller.autoConnectSelectedBoard()
            }
            ACTION_AUTO_CONNECT_ACCESSORIES -> {
                controller.promoteConnectedDeviceForeground()
                AccessorySessionManager.start(applicationContext)
            }
            ACTION_COMPANION_DEVICE_APPEARED -> {
                controller.promoteConnectedDeviceForeground()
                intent.getStringExtra(EXTRA_COMPANION_ADDRESS)?.let(controller::connectCompanionDevice)
                    ?: controller.stopIfIdle()
            }
            else -> controller.stopIfIdle()
        }
        return if (controller.isStopping) START_NOT_STICKY else START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        controller.exitFromNotification()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        AccessorySessionManager.stopAll()
        controller.onServiceDestroy()
        BoardSessionHost.detach(this)
        super.onDestroy()
    }
}
