package expo.modules.vescapecore.service

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CoreForegroundServiceLauncherTest {
    @Test
    fun `connected-device action without bluetooth permission skips service start`() {
        assertEquals(
            ForegroundServiceLaunchSkipReason.BluetoothPermissionMissing,
            foregroundServiceLaunchSkipReason(
                ForegroundServiceLaunchPreflight(
                    action = ForegroundServiceStartAction.BoardSession,
                    bluetoothConnectGranted = false,
                ),
            ),
        )
    }

    @Test
    fun `virtual board session starts without bluetooth permission`() {
        assertNull(
            foregroundServiceLaunchSkipReason(
                ForegroundServiceLaunchPreflight(
                    action = ForegroundServiceStartAction.BoardSession,
                    bluetoothConnectGranted = false,
                    virtualBoard = true,
                ),
            ),
        )
    }

    @Test
    fun `gps action without location permission skips service start`() {
        assertEquals(
            ForegroundServiceLaunchSkipReason.LocationPermissionMissing,
            foregroundServiceLaunchSkipReason(
                ForegroundServiceLaunchPreflight(
                    action = ForegroundServiceStartAction.GpsMonitoring,
                    locationGranted = false,
                ),
            ),
        )
    }

    @Test
    fun `Ride Together observe does not require bluetooth or location permission`() {
        assertNull(
            foregroundServiceLaunchSkipReason(
                ForegroundServiceLaunchPreflight(
                    action = ForegroundServiceStartAction.RideTogetherObserve,
                    bluetoothConnectGranted = false,
                    locationGranted = false,
                ),
            ),
        )
    }
}
