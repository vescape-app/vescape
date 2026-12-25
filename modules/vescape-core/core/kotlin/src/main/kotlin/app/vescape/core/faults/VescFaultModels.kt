package app.vescape.core.faults

import app.vescape.core.protocol.RefloatTelemetry

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultModels.swift `VescFaultOccurrence`
 * @parity /modules/vescape-core/src/index.ts `VescFaultOccurrence`
 */
data class VescFaultOccurrence(
  val id: String,
  val boardId: String,
  val code: Int,
  val occurredAtMs: Long,
  val lastObservedAtMs: Long,
  val clearedAtMs: Long?,
  val dismissed: Boolean,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "id" to id,
    "boardId" to boardId,
    "code" to code,
    "occurredAtMs" to occurredAtMs,
    "lastObservedAtMs" to lastObservedAtMs,
    "clearedAtMs" to clearedAtMs,
    "dismissed" to dismissed,
  )
}

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultModels.swift `VescFaultStoring`
 * @platform-diff Kotlin uses suspend functions for Room DAO compatibility; Swift uses synchronous
 * throwing functions for GRDB compatibility and returns a Bool from `upsert`.
 */
interface VescFaultStore {
  suspend fun getForBoard(boardId: String): List<VescFaultOccurrence>
  suspend fun getAll(): List<VescFaultOccurrence>
  suspend fun openLive(boardId: String): VescFaultOccurrence?
  suspend fun upsert(occurrence: VescFaultOccurrence)
  suspend fun setDismissed(id: String, dismissed: Boolean): Boolean
}

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultModels.swift `VescFaultCaptureSample`
 * @parity /modules/vescape-core/src/index.ts `VescFaultCaptureSample`
 */
data class VescFaultCaptureSample(
  val capturedAtMs: Long,
  val speed: Double?,
  val dutyCycle: Double?,
  val erpm: Double?,
  val batteryVoltage: Double?,
  val batteryCurrent: Double?,
  val motorCurrent: Double?,
  val tempMosfet: Double?,
  val tempMotor: Double?,
  val pitch: Double?,
  val roll: Double?,
  val balancePitch: Double?,
  val adc1: Double?,
  val adc2: Double?,
  val state: Int?,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "capturedAtMs" to capturedAtMs,
    "speed" to speed,
    "dutyCycle" to dutyCycle,
    "erpm" to erpm,
    "batteryVoltage" to batteryVoltage,
    "batteryCurrent" to batteryCurrent,
    "motorCurrent" to motorCurrent,
    "tempMosfet" to tempMosfet,
    "tempMotor" to tempMotor,
    "pitch" to pitch,
    "roll" to roll,
    "balancePitch" to balancePitch,
    "adc1" to adc1,
    "adc2" to adc2,
    "state" to state,
  )

  companion object {
    fun fromTelemetry(telemetry: RefloatTelemetry): VescFaultCaptureSample = VescFaultCaptureSample(
      capturedAtMs = telemetry.lastPacketAt,
      speed = telemetry.speed,
      dutyCycle = telemetry.dutyCycle,
      erpm = telemetry.erpm.toDouble(),
      batteryVoltage = telemetry.batteryVoltage,
      batteryCurrent = telemetry.batteryCurrent,
      motorCurrent = telemetry.motorCurrent,
      tempMosfet = telemetry.tempMosfet,
      tempMotor = telemetry.tempMotor,
      pitch = telemetry.pitch,
      roll = telemetry.roll,
      balancePitch = telemetry.balancePitch,
      adc1 = telemetry.adc1,
      adc2 = telemetry.adc2,
      state = telemetry.state,
    )

    fun fromLiveSample(map: Map<String, Any?>): VescFaultCaptureSample? {
      val capturedAt = (map["lastPacketAt"] as? Number)?.toLong() ?: return null
      fun num(key: String) = (map[key] as? Number)?.toDouble()
      return VescFaultCaptureSample(
        capturedAtMs = capturedAt,
        speed = num("speed"),
        dutyCycle = num("dutyCycle"),
        erpm = num("erpm"),
        batteryVoltage = num("batteryVoltage"),
        batteryCurrent = num("batteryCurrent"),
        motorCurrent = num("motorCurrent"),
        tempMosfet = num("tempMosfet"),
        tempMotor = num("tempMotor"),
        pitch = num("pitch"),
        roll = num("roll"),
        balancePitch = num("balancePitch"),
        adc1 = num("adc1"),
        adc2 = num("adc2"),
        state = (map["state"] as? Number)?.toInt(),
      )
    }
  }
}

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultModels.swift `VescFaultCapture`
 * @parity /modules/vescape-core/src/index.ts `VescFaultCapture`
 */
data class VescFaultCapture(
  val occurrenceId: String,
  val boardId: String,
  val startedAtMs: Long,
  val openedAtMs: Long,
  val sampleCount: Int,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "occurrenceId" to occurrenceId,
    "boardId" to boardId,
    "startedAtMs" to startedAtMs,
    "openedAtMs" to openedAtMs,
    "sampleCount" to sampleCount,
  )
}

/**
 * @parity /modules/vescape-core/core/swift/faults/VescFaultModels.swift `VescFaultCaptureStoring`
 * @platform-diff Kotlin uses suspend functions for Room DAO compatibility; Swift uses synchronous
 * throwing functions for GRDB compatibility.
 */
interface VescFaultCaptureStore {
  suspend fun saveCapture(capture: VescFaultCapture, samples: List<VescFaultCaptureSample>)
  suspend fun getCapture(occurrenceId: String): VescFaultCapture?
  suspend fun getSamples(occurrenceId: String): List<VescFaultCaptureSample>
}
