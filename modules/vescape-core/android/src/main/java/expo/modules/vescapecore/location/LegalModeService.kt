package expo.modules.vescapecore.location

import android.content.Context
import expo.modules.kotlin.exception.CodedException
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.telemetry.AppDataRepository
import kotlinx.coroutines.CancellationException

/**
 * @parity /modules/vescape-core/ios/location/LegalModeService.swift `LegalModeFailure`
 */
internal class LegalModeFailure(
  code: String,
  message: String,
  cause: Throwable? = null,
) : CodedException(code, message, cause)

/**
 * @parity /modules/vescape-core/ios/location/LegalModeService.swift
 */
internal class LegalModeService(context: Context) {
  private val appCtx = context.applicationContext
  private val resolver by lazy { LegalPolicyResolver(appCtx) }
  private val catalog by lazy { LegalPolicyCatalog(appCtx) }

  /**
   * @parity /modules/vescape-core/ios/location/LegalModeService.swift `refreshLegalPolicy`
   */
  suspend fun refreshLegalPolicy() {
    RecordingStorageFailure.requireAvailable()
    val repository = AppDataRepository.get(appCtx)
    val settings = try {
      repository.getTypedSettings()
    } catch (error: CancellationException) {
      throw error
    } catch (error: Throwable) {
      RecordingStorageFailure.reportRead("legal_policy_settings_read", error)
      throw LegalModeFailure("APP_STORAGE_READ_FAILED", "Could not read settings", error)
    }
    val latitude = settings.lastGpsLatitude
    val longitude = settings.lastGpsLongitude
    val resolution = if (latitude != null && longitude != null) {
      resolver.resolve(latitude, longitude)
    } else {
      LegalPolicyResolution.Resolved(null)
    }
    if (resolution is LegalPolicyResolution.Unavailable) {
      throw LegalModeFailure("LEGAL_POLICY_UNAVAILABLE", "Could not resolve Legal Policy")
    }
    try {
      repository.updateLegalPolicy((resolution as LegalPolicyResolution.Resolved).countryCode)
      BoardSessionHost.reloadAlertRules(appCtx)
    } catch (error: CancellationException) {
      throw error
    } catch (error: Throwable) {
      RecordingStorageFailure.report("legal_policy_save", "write_failed", error)
      throw LegalModeFailure("APP_STORAGE_WRITE_FAILED", "Could not save Legal Policy", error)
    }
  }

  /**
   * @parity /modules/vescape-core/ios/location/LegalModeService.swift `setLegalMode`
   */
  suspend fun setLegalMode(boardId: String, enabled: Boolean) {
    RecordingStorageFailure.requireAvailable()
    val repository = AppDataRepository.get(appCtx)
    val board = try {
      repository.getBoard(boardId)
    } catch (error: CancellationException) {
      throw error
    } catch (error: Throwable) {
      RecordingStorageFailure.reportRead("legal_mode_board_read", error)
      throw LegalModeFailure("APP_STORAGE_READ_FAILED", "Could not read Board", error)
    }
    if (board == null) {
      throw LegalModeFailure("BOARD_NOT_FOUND", "Board not found: $boardId")
    }
    if (enabled) {
      BoardSessionHost.legalModeEnableError(boardId)?.let { (code, message) ->
        throw LegalModeFailure(code, message)
      }
      val settings = try {
        repository.getTypedSettings()
      } catch (error: CancellationException) {
        throw error
      } catch (error: Throwable) {
        RecordingStorageFailure.reportRead("legal_mode_settings_read", error)
        throw LegalModeFailure("APP_STORAGE_READ_FAILED", "Could not read settings", error)
      }
      val jurisdictionCode = settings.legalPolicy?.get("jurisdictionCode")
      if (jurisdictionCode == null || catalog.speeds(jurisdictionCode) == null) {
        throw LegalModeFailure("LEGAL_POLICY_UNRESOLVED", "Resolved Legal Policy required")
      }
    }
    try {
      repository.updateLegalMode(boardId, enabled)
      BoardSessionHost.reloadAlertRules(appCtx)
    } catch (error: CancellationException) {
      throw error
    } catch (error: Throwable) {
      RecordingStorageFailure.report("legal_mode_save", "write_failed", error)
      throw LegalModeFailure("APP_STORAGE_WRITE_FAILED", "Could not save Legal Mode", error)
    }
  }
}
