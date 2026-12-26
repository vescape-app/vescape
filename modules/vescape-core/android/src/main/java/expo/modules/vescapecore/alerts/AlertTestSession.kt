package expo.modules.vescapecore.alerts

import android.content.Context
import android.os.Handler
import android.os.Looper
import app.vescape.core.alerts.AlertRule
import app.vescape.core.alerts.normalizedAlertRepeatSeconds
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.telemetry.AppDataRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/**
 * @parity /modules/vescape-core/ios/alerts/AlertTestSession.swift
 */
internal class AlertTestSession(
  private val mainHandler: Handler = Handler(Looper.getMainLooper()),
) {
  private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
  private var testFeedback: AlertFeedback? = null
  private var testCoordinator: AlertCoordinator? = null
  private var testControlId: String? = null
  private var pendingTestValue: Double? = null
  private var testSettingsJob: Job? = null
  private var testGeneration = 0L

  // @platform-diff Android previews Geiger sound from the module rather than BoardSessionController.
  private var previewFeedback: AlertFeedback? = null
  private var previewGeigerJob: Job? = null
  private var previewGeneration = 0L

  fun start(context: Context, ruleMaps: List<Map<String, Any?>>) {
    stop()
    val rules = ruleMaps.mapNotNull { it.toAlertTestRule() }
    val controlId = rules.firstOrNull()?.controlId ?: return
    if (rules.any { it.controlId != controlId }) return

    val appCtx = context.applicationContext
    val generation = ++testGeneration
    testControlId = controlId

    testSettingsJob = scope.launch {
      val settings = try {
        AppDataRepository.get(appCtx).getTypedSettings()
      } catch (error: CancellationException) {
        throw error
      } catch (error: Throwable) {
        RecordingStorageFailure.reportRead("alert_test_settings", error)
        return@launch
      }
      mainHandler.post {
        if (testGeneration != generation) return@post
        val feedback = AlertFeedback(
          appCtx,
          mainHandler,
          speedScaleAllowed = false,
          initialSettings = settings,
          reportToSentry = false,
        )
        val coordinator = AlertCoordinator(feedback = { feedback }, vibrateSingles = false)
        coordinator.distanceUnit = settings.distanceUnit
        coordinator.temperatureUnit = settings.temperatureUnit
        coordinator.replaceRules(rules)
        testFeedback = feedback
        testCoordinator = coordinator
        val buffered = pendingTestValue
        pendingTestValue = null
        if (buffered != null) update(buffered)
      }
    }
  }

  fun update(value: Double) {
    val controlId = testControlId ?: return
    val coordinator = testCoordinator
    if (coordinator == null) {
      pendingTestValue = value
      return
    }
    coordinator.evaluateValues(
      values = mapOf(controlId to if (controlId == "battery") 48.0 else value),
      batteryPercent = value.takeIf { controlId == "battery" },
      onDiagnostic = { _, _ -> },
    )
  }

  fun stop() {
    testGeneration++
    testSettingsJob?.cancel()
    testSettingsJob = null
    pendingTestValue = null
    testCoordinator?.stopAllGeiger()
    testCoordinator = null
    testControlId = null
    testFeedback?.release()
    testFeedback = null
  }

  fun setDistanceUnit(unit: String) {
    mainHandler.post { testCoordinator?.distanceUnit = unit }
  }

  fun setTemperatureUnit(unit: String) {
    mainHandler.post { testCoordinator?.temperatureUnit = unit }
  }

  fun startGeigerSimulation(context: Context, spec: String, rangeDepth: Double) {
    val appCtx = context.applicationContext
    previewGeigerJob?.cancel()
    val generation = ++previewGeneration
    previewGeigerJob = scope.launch {
      val settings = try {
        AppDataRepository.get(appCtx).getTypedSettings()
      } catch (error: CancellationException) {
        throw error
      } catch (error: Throwable) {
        RecordingStorageFailure.reportRead("geiger_simulation_settings", error)
        return@launch
      }
      mainHandler.post {
        if (previewGeneration != generation) return@post
        val existing = previewFeedback
        val feedback = if (existing != null) {
          existing.setSoundSettings(settings)
          existing
        } else {
          AlertFeedback(
            appCtx,
            mainHandler,
            speedScaleAllowed = false,
            initialSettings = settings,
            reportToSentry = false,
          ).also { previewFeedback = it }
        }
        feedback.updateGeiger("preview", spec, rangeDepth)
      }
    }
  }

  fun stopGeigerSimulation() {
    previewGeneration++
    previewGeigerJob?.cancel()
    previewGeigerJob = null
    previewFeedback?.stopGeiger("preview")
  }

  fun releasePreview() {
    stopGeigerSimulation()
    previewFeedback?.release()
    previewFeedback = null
  }

  companion object {
    val shared = AlertTestSession()

    /**
     * @parity /modules/vescape-core/ios/alerts/AlertTestSession.swift `alertTestRule`
     * @parity /modules/vescape-core/src/index.ts `AlertTestRule`
     */
    internal fun Map<String, Any?>.toAlertTestRule(): AlertRule? {
      val id = this["id"] as? String ?: return null
      val controlId = this["controlId"] as? String ?: return null
      val threshold = (this["threshold"] as? Number)?.toDouble() ?: return null
      val thresholdMax = (this["thresholdMax"] as? Number)?.toDouble()
      val spec = this["spec"] as? String ?: return null
      return AlertRule(
        boardId = "alert-test",
        id = id,
        controlId = controlId,
        threshold = threshold,
        thresholdMax = thresholdMax,
        enabled = true,
        spec = spec,
        createdAt = 0,
        repeatEverySeconds = normalizedAlertRepeatSeconds((this["repeatEverySeconds"] as? Number)?.toDouble()),
      )
    }
  }
}
