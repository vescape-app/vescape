package expo.modules.vescapecore.faults

import android.content.Context
import app.vescape.core.faults.VescFaultCaptureTracker
import expo.modules.vescapecore.database.VescapeDatabase
import expo.modules.vescapecore.database.VescFaultCaptureEntity
import expo.modules.vescapecore.database.VescFaultCaptureSampleEntity

typealias VescFaultCaptureSample = app.vescape.core.faults.VescFaultCaptureSample
typealias VescFaultCapture = app.vescape.core.faults.VescFaultCapture
typealias VescFaultCaptureStore = app.vescape.core.faults.VescFaultCaptureStore

/**
 * @parity /modules/vescape-core/ios/faults/VescFaultCaptureCoordinator.swift
 */
class VescFaultCaptureCoordinator(
  store: VescFaultCaptureStore,
) {
  private val tracker = VescFaultCaptureTracker(store)

  @Volatile
  var recentWindow: (() -> List<Map<String, Any?>>)? = null
    set(value) {
      field = value
      tracker.recentSamples = value?.let { provider ->
        { provider().mapNotNull { VescFaultCaptureSample.fromLiveSample(it) } }
      }
    }

  suspend fun capturePast(occurrenceId: String, boardId: String, openedAtMs: Long) =
    tracker.capturePast(occurrenceId, boardId, openedAtMs)

  fun setCollectionEnabled(enabled: Boolean) = tracker.setCollectionEnabled(enabled)

  suspend fun capture(occurrenceId: String): VescFaultCapture? = tracker.capture(occurrenceId)

  suspend fun samples(occurrenceId: String): List<VescFaultCaptureSample> = tracker.samples(occurrenceId)

  companion object {
    internal const val PRE_ROLL_MS = VescFaultCaptureTracker.PRE_ROLL_MS

    @Volatile
    private var instance: VescFaultCaptureCoordinator? = null

    fun get(context: Context): VescFaultCaptureCoordinator {
      return instance ?: synchronized(this) {
        instance ?: run {
          val dao = VescapeDatabase.get(context.applicationContext).vescapeDao()
          VescFaultCaptureCoordinator(RoomVescFaultCaptureStore(dao)).also { instance = it }
        }
      }
    }
  }
}

private class RoomVescFaultCaptureStore(
  private val dao: expo.modules.vescapecore.database.VescapeDao,
) : VescFaultCaptureStore {
  override suspend fun saveCapture(capture: VescFaultCapture, samples: List<VescFaultCaptureSample>) = dao.saveVescFaultCapture(
    VescFaultCaptureEntity(
      occurrenceId = capture.occurrenceId,
      boardId = capture.boardId,
      startedAtMs = capture.startedAtMs,
      openedAtMs = capture.openedAtMs,
      sampleCount = capture.sampleCount,
    ),
    samples.map {
      VescFaultCaptureSampleEntity(
        occurrenceId = capture.occurrenceId,
        capturedAtMs = it.capturedAtMs,
        speed = it.speed,
        dutyCycle = it.dutyCycle,
        erpm = it.erpm,
        batteryVoltage = it.batteryVoltage,
        batteryCurrent = it.batteryCurrent,
        motorCurrent = it.motorCurrent,
        tempMosfet = it.tempMosfet,
        tempMotor = it.tempMotor,
        pitch = it.pitch,
        roll = it.roll,
        balancePitch = it.balancePitch,
        adc1 = it.adc1,
        adc2 = it.adc2,
        state = it.state,
      )
    },
  )

  override suspend fun getCapture(occurrenceId: String): VescFaultCapture? =
    dao.getVescFaultCapture(occurrenceId)?.let {
      VescFaultCapture(
        occurrenceId = it.occurrenceId,
        boardId = it.boardId,
        startedAtMs = it.startedAtMs,
        openedAtMs = it.openedAtMs,
        sampleCount = it.sampleCount,
      )
    }

  override suspend fun getSamples(occurrenceId: String): List<VescFaultCaptureSample> =
    dao.getVescFaultCaptureSamples(occurrenceId).map {
      VescFaultCaptureSample(
        capturedAtMs = it.capturedAtMs,
        speed = it.speed,
        dutyCycle = it.dutyCycle,
        erpm = it.erpm,
        batteryVoltage = it.batteryVoltage,
        batteryCurrent = it.batteryCurrent,
        motorCurrent = it.motorCurrent,
        tempMosfet = it.tempMosfet,
        tempMotor = it.tempMotor,
        pitch = it.pitch,
        roll = it.roll,
        balancePitch = it.balancePitch,
        adc1 = it.adc1,
        adc2 = it.adc2,
        state = it.state,
      )
    }
}
