package expo.modules.vescapecore.navigation

import android.content.Context
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.telemetry.AppDataRepository
import kotlinx.coroutines.CancellationException

/**
 * @parity /modules/vescape-core/ios/navigation/NavigationTargetService.swift
 */
internal object NavigationTargetService {
  /**
   * @parity /modules/vescape-core/ios/navigation/NavigationTargetService.swift `setDirectionPoint`
   */
  suspend fun setDirectionPoint(context: Context, latitude: Double?, longitude: Double?) {
    val appCtx = context.applicationContext
    val repository = AppDataRepository.get(appCtx)
    repository.setDirectionPoint(latitude, longitude)
    BoardSessionHost.reloadRideTogetherTarget(appCtx)

    val navigation = NavigationController.get(appCtx)
    if (latitude == null || longitude == null) {
      navigation.clear()
    } else {
      val origin = navigationOrigin(repository)
      navigation.setTarget(latitude, longitude, origin?.first, origin?.second)
    }
  }

  /**
   * @parity /modules/vescape-core/ios/navigation/NavigationTargetService.swift `recomputeNavigation`
   */
  suspend fun recomputeNavigation(context: Context) {
    RecordingStorageFailure.requireAvailable()
    val appCtx = context.applicationContext
    val repository = AppDataRepository.get(appCtx)
    val directionPoint = try {
      repository.getDirectionPoint()
    } catch (error: CancellationException) {
      throw error
    } catch (error: Throwable) {
      RecordingStorageFailure.reportRead("direction_point_read", error)
      return
    } ?: return
    val origin = navigationOrigin(repository)
    NavigationController.get(appCtx).recompute(
      directionPoint.first,
      directionPoint.second,
      origin?.first,
      origin?.second,
    )
  }

  /**
   * @parity /modules/vescape-core/ios/navigation/NavigationTargetService.swift `setNavigationProfile`
   */
  suspend fun setNavigationProfile(context: Context, profile: String) {
    RecordingStorageFailure.requireAvailable()
    val appCtx = context.applicationContext
    NavigationController.get(appCtx).selectProfile(NavigationProfile.fromWire(profile))
    recomputeNavigation(appCtx)
  }

  /**
   * @parity /modules/vescape-core/ios/navigation/NavigationTargetService.swift `navigationOrigin`
   */
  internal suspend fun navigationOrigin(repository: AppDataRepository): Pair<Double, Double>? {
    BoardSessionHost.currentRiderPosition()?.let { return it.latitude to it.longitude }
    val settings = try {
      repository.getTypedSettings()
    } catch (error: CancellationException) {
      throw error
    } catch (error: Throwable) {
      RecordingStorageFailure.reportRead("navigation_origin_settings_read", error)
      return null
    }
    val latitude = settings.lastGpsLatitude ?: return null
    val longitude = settings.lastGpsLongitude ?: return null
    return latitude to longitude
  }
}
