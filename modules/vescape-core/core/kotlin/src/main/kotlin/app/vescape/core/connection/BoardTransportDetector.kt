package app.vescape.core.connection

import androidx.annotation.MainThread
import app.vescape.core.protocol.BoardTransport
import app.vescape.core.protocol.COMM_BMS_GET_VALUES
import app.vescape.core.protocol.COMM_CUSTOM_APP_DATA
import app.vescape.core.protocol.COMM_FORWARD_CAN
import app.vescape.core.protocol.COMM_FW_VERSION
import app.vescape.core.protocol.COMM_PING_CAN
import app.vescape.core.protocol.REFLOAT_GET_ALLDATA
import app.vescape.core.protocol.REFLOAT_MAGIC
import app.vescape.core.config.RefloatConfigProtocol
import app.vescape.core.config.RefloatConfigProtocolResult
import app.vescape.core.protocol.VescPacketReassembler
import app.vescape.core.runtime.Cancellable
import app.vescape.core.runtime.DiagnosticsSink
import app.vescape.core.runtime.Scheduler
import app.vescape.core.protocol.parseBmsValues
import app.vescape.core.protocol.parseFwVersion
import app.vescape.core.protocol.parseRefloatGetAllData

private const val DETECT_CONNECT_TIMEOUT_MS = 8_000L
private const val DETECT_FW_DELAY_MS = 300L
private const val DETECT_PING_DELAY_MS = 600L
private const val DETECT_TRANSPORT_RELEASE_DELAY_MS = 600L

private const val DETECT_PROBE_BMS_DELAY_MS = 300L
private const val DETECT_PROBE_FW_DELAY_MS = 600L
private const val DETECT_PROBE_INFO_DELAY_MS = 900L
private const val DETECT_CONNECT_SETTLE_MS = 500L
private const val DETECT_CONNECT_RETRY_BACKOFF_MS = 400L
private const val DETECT_CONNECT_MAX_ATTEMPTS = 3

/**
 * @parity /modules/vescape-core/core/swift/connection/BoardTransportDetector.swift
 */
@MainThread
class BoardTransportDetector(
  private val scheduler: Scheduler,
  private val probeId: String,
  private val deviceId: String,
  openTransport: (SessionTransportListener) -> SessionTransport,
  private val diagnostics: DiagnosticsSink,
  private val onProgress: (Map<String, Any?>) -> Unit,
  private val onComplete: (TransportDetection.Result) -> Unit,
  private val onError: (String, String) -> Unit,
  private val nowMs: () -> Long = { System.currentTimeMillis() },
) : SessionTransportListener {

  private enum class Phase { Connecting, Pinging, Probing }

  private val reassembler = VescPacketReassembler()
  private val sessionTransport: SessionTransport = openTransport(this)

  private val responders = linkedSetOf<Int>()
  private val probeQueue = ArrayDeque<BoardTransport>()
  private val observations = mutableListOf<TransportDetection.Probe>()
  private var current: BoardTransport? = null
  private var currentConfirmed = false
  private var currentHasBms = false
  private var currentVescFirmwareVersion: String? = null
  private var currentRefloatVersion: String? = null
  private var currentRefloatBaseVersion: String? = null
  private var connectAttempts = 0
  private var phase = Phase.Connecting
  private var stepTimeout: Cancellable? = null
  private var finished = false
  private var startMs = 0L

  private fun elapsed(): Long = nowMs() - startMs

  /**
   * @parity /modules/vescape-core/core/swift/connection/BoardTransportDetector.swift `emitProgress`
   * @parity /modules/vescape-core/src/index.ts `BoardProbeStep`
   */
  private fun emitProgress(step: String, transport: BoardTransport? = null, withCanIds: Boolean = false) {
    val payload = mutableMapOf<String, Any?>("probeId" to probeId, "step" to step, "elapsedMs" to elapsed())
    if (transport != null) payload["transport"] = BoardTransport.toBridge(transport)
    if (withCanIds) payload["canIds"] = responders.toList()
    recordProbeDiagnostic(
      "board_probe_progress",
      mapOf(
        "message" to "Board Probe progress: $step",
        "step" to step,
        "transport" to BoardTransport.toBridge(transport),
        "can_ids" to responders.toList().takeIf { withCanIds },
      ),
    )
    onProgress(payload)
  }

  private fun recordProbeDiagnostic(eventName: String, properties: Map<String, Any?> = emptyMap()) {
    diagnostics.record(
      eventName,
      mapOf(
        "operation" to "board_probe",
        "probe_id" to probeId,
        "phase" to phase.name.lowercase(),
        "ble_id" to deviceId,
        "elapsed_ms" to elapsed(),
      ) + properties,
    )
  }

  fun start() {
    startMs = nowMs()
    diagnostics.record(
      "board_probe_started",
      mapOf("message" to "Board Probe started", "probe_id" to probeId, "ble_id" to deviceId),
    )
    phase = Phase.Connecting
    attemptConnect(initial = true)
  }

  private fun attemptConnect(initial: Boolean) {
    if (finished) return
    connectAttempts++
    emitProgress("connecting")
    val delay = if (initial) DETECT_CONNECT_SETTLE_MS else DETECT_CONNECT_RETRY_BACKOFF_MS
    scheduler.postDelayed(delay) {
      if (finished) return@postDelayed
      sessionTransport.disconnect(intentional = true)
      sessionTransport.connect(deviceId)
      armStep(DETECT_CONNECT_TIMEOUT_MS) {
        fail("PROBE_CONNECT_TIMEOUT", "Probe could not connect to the board")
      }
    }
  }

  override fun onTransportConnected() {
    if (finished) return
    diagnostics.record(
      "board_probe_ble_connected",
      mapOf("message" to "BLE connected", "probe_id" to probeId, "ble_id" to deviceId, "elapsed_ms" to elapsed()),
    )
  }

  override fun onTransportSubscribing() {
    if (finished || phase != Phase.Connecting) return
    emitProgress("handshake")
  }

  override fun onTransportReady() {
    if (finished || phase != Phase.Connecting) return
    cancelStep()
    diagnostics.record(
      "board_probe_service_ready",
      mapOf("message" to "VESC service ready", "probe_id" to probeId, "elapsed_ms" to elapsed()),
    )
    emitProgress("pinging")
    phase = Phase.Pinging
    scheduler.postDelayed(DETECT_FW_DELAY_MS) { if (!finished) sessionTransport.sendPayload(byteArrayOf(COMM_FW_VERSION.toByte())) }
    scheduler.postDelayed(DETECT_PING_DELAY_MS) { if (!finished) sessionTransport.sendPayload(byteArrayOf(COMM_PING_CAN.toByte())) }
    armStep(DETECT_CAN_PING_TIMEOUT_MS) { beginProbing() }
  }

  override fun onTransportDisconnected(intentional: Boolean, status: Int?, message: String?) {
    if (finished || intentional) return
    if (phase == Phase.Connecting) {
      if (connectAttempts < DETECT_CONNECT_MAX_ATTEMPTS) {
        cancelStep()
        diagnostics.record(
          "board_probe_connect_retry",
          mapOf(
            "message" to "Connect attempt failed, retrying",
            "probe_id" to probeId,
            "status" to status,
            "attempt" to connectAttempts,
            "elapsed_ms" to elapsed(),
          ),
        )
        attemptConnect(initial = false)
        return
      }
      fail("PROBE_DISCONNECTED", "Board disconnected during probe (status=$status)")
    } else {
      recordProbeDiagnostic(
        "board_probe_disconnected_mid_detection",
        mapOf(
          "message" to "Board Probe disconnected mid-detection",
          "status" to status,
          "current_transport" to BoardTransport.toBridge(current),
          "current_confirmed" to currentConfirmed,
          "current_has_bms" to currentHasBms,
          "confirmed_count" to observations.count { it.confirmed },
        ),
      )
      finalizeCurrentObservation()
      finishResolved()
    }
  }

  override fun onTransportFailure(code: String, message: String) {
    if (!finished) fail(code, message)
  }

  override fun onTransportBytes(chunk: ByteArray) {
    if (finished) return
    for (payload in reassembler.feed(chunk)) handlePayload(payload)
  }

  private fun handlePayload(payload: ByteArray) {
    if (payload.isEmpty()) return
    when (payload[0].toInt() and 0xff) {
      COMM_PING_CAN -> if (phase == Phase.Pinging) {
        var changed = false
        for (i in 1 until payload.size) {
          changed = responders.add(payload[i].toInt() and 0xff) || changed
        }
        if (changed) {
          recordProbeDiagnostic(
            "board_probe_can_responders_updated",
            mapOf(
              "message" to "Board Probe CAN responders updated",
              "can_ids" to responders.toList(),
              "can_id_count" to responders.size,
            ),
          )
        }
      }
      COMM_CUSTOM_APP_DATA -> if (phase == Phase.Probing && current != null) {
        val sample = parseRefloatGetAllData(payload, avgLatency = null, packetAt = nowMs(), location = null)
        if (sample != null) markConfirmed()
        markRefloatInfo(payload)
      }
      COMM_FW_VERSION -> if (phase == Phase.Probing && current != null) markFwVersion(payload)
      COMM_BMS_GET_VALUES -> if (phase == Phase.Probing && current != null) {
        if (parseBmsValues(payload, nowMs()) != null) markBms()
      }
      COMM_FORWARD_CAN -> if (phase == Phase.Probing && current != null && payload.size >= 3) {
        if (!forwardedForCurrent(payload)) return
        if ((payload[2].toInt() and 0xff) == COMM_FW_VERSION) {
          markFwVersion(payload.copyOfRange(2, payload.size))
        }
        markRefloatInfo(payload)
        if ((payload[2].toInt() and 0xff) == COMM_BMS_GET_VALUES &&
          parseBmsValues(payload.copyOfRange(2, payload.size), nowMs()) != null
        ) {
          markBms()
        }
      }
    }
  }

  private fun beginProbing() {
    if (finished) return
    phase = Phase.Probing
    probeQueue.clear()
    probeQueue.addAll(TransportDetection.candidatesToProbe(responders.toList()))
    probeNext()
  }

  private fun probeNext() {
    cancelStep()
    currentConfirmed = false
    currentHasBms = false
    currentVescFirmwareVersion = null
    currentRefloatVersion = null
    currentRefloatBaseVersion = null
    current = probeQueue.removeFirstOrNull()
    val transport = current ?: return finishResolved()
    emitProgress("probing", transport, withCanIds = true)
    diagnostics.record(
      "board_probe_transport_probe_started",
      mapOf(
        "message" to "Probing transport",
        "probe_id" to probeId,
        "transport" to BoardTransport.toBridge(transport),
        "elapsed_ms" to elapsed(),
      ),
    )
    sendProbeBurst(transport)
    scheduler.postDelayed(DETECT_PROBE_TIMEOUT_MS / 2) { sendProbeBurst(transport) }
    armStep(DETECT_PROBE_TIMEOUT_MS) { finalizeProbe() }
  }

  private fun sendProbeBurst(transport: BoardTransport) {
    if (finished || current !== transport) return
    sessionTransport.sendPayload(probePayload(transport))
    scheduler.postDelayed(DETECT_PROBE_BMS_DELAY_MS) {
      if (!finished && current === transport) sessionTransport.sendPayload(bmsProbePayload(transport))
    }
    scheduler.postDelayed(DETECT_PROBE_FW_DELAY_MS) {
      if (!finished && current === transport) sessionTransport.sendPayload(fwVersionPayload(transport))
    }
    scheduler.postDelayed(DETECT_PROBE_INFO_DELAY_MS) {
      if (!finished && current === transport) sessionTransport.sendPayload(RefloatConfigProtocol.buildGetInfo(transport))
    }
  }

  private fun markConfirmed() {
    if (currentConfirmed) return
    currentConfirmed = true
    recordProbeDiagnostic(
      "board_probe_telemetry_confirmed",
      mapOf(
        "message" to "Board Probe telemetry confirmed transport",
        "transport" to BoardTransport.toBridge(current),
        "can_ids" to responders.toList(),
      ),
    )
    emitProgress(if (currentHasBms) "identity" else "bms", current, withCanIds = true)
  }

  private fun markBms() {
    if (currentHasBms) return
    currentHasBms = true
    recordProbeDiagnostic(
      "board_probe_bms_detected",
      mapOf(
        "message" to "Board Probe detected smart-BMS",
        "transport" to BoardTransport.toBridge(current),
      ),
    )
    if (currentConfirmed) emitProgress("identity", current, withCanIds = true)
  }

  private fun markFwVersion(payload: ByteArray) {
    val firmware = parseFwVersion(payload) ?: return
    currentVescFirmwareVersion = firmware
    recordProbeDiagnostic(
      "board_probe_firmware_detected",
      mapOf(
        "message" to "Board Probe detected VESC firmware",
        "transport" to BoardTransport.toBridge(current),
        "vesc_firmware_version" to firmware,
      ),
    )
  }

  private fun markRefloatInfo(payload: ByteArray) {
    val version = when (val result = RefloatConfigProtocol.parseGetInfoResponse(payload)) {
      is RefloatConfigProtocolResult.Success -> result.value.version
      is RefloatConfigProtocolResult.Failure -> return
    }
    currentRefloatVersion = version
    currentRefloatBaseVersion = RefloatConfigProtocol.normalizeBaseVersion(version)
    recordProbeDiagnostic(
      "board_probe_refloat_detected",
      mapOf(
        "message" to "Board Probe detected Refloat identity",
        "transport" to BoardTransport.toBridge(current),
        "refloat_version" to currentRefloatVersion,
        "refloat_base_version" to currentRefloatBaseVersion,
      ),
    )
  }

  private fun finalizeProbe() {
    finalizeCurrentObservation()
    probeNext()
  }

  private fun finalizeCurrentObservation() {
    val transport = current ?: return
    cancelStep()
    observations.add(
      TransportDetection.Probe(
        transport = transport,
        confirmed = currentConfirmed,
        hasBms = currentHasBms,
        vescFirmwareVersion = currentVescFirmwareVersion,
        refloatVersion = currentRefloatVersion,
        refloatBaseVersion = currentRefloatBaseVersion,
      ),
    )
    recordProbeDiagnostic(
      "board_probe_transport_finished",
      mapOf(
        "message" to if (currentConfirmed) "Board Probe transport finished confirmed" else "Board Probe transport finished unconfirmed",
        "transport" to BoardTransport.toBridge(transport),
        "confirmed" to currentConfirmed,
        "has_bms" to currentHasBms,
        "vesc_firmware_version" to currentVescFirmwareVersion,
        "refloat_version" to currentRefloatVersion,
        "refloat_base_version" to currentRefloatBaseVersion,
      ),
    )
    if (currentConfirmed) {
      diagnostics.record(
        "board_probe_transport_confirmed",
        mapOf(
          "message" to "Transport confirmed by telemetry sample",
          "probe_id" to probeId,
          "transport" to BoardTransport.toBridge(transport),
          "has_bms" to currentHasBms,
          "vesc_firmware_version" to currentVescFirmwareVersion,
          "refloat_version" to currentRefloatVersion,
          "refloat_base_version" to currentRefloatBaseVersion,
          "elapsed_ms" to elapsed(),
        ),
      )
    }
    current = null
  }

  private fun finishResolved() {
    if (finished) return
    val result = TransportDetection.resolve(observations)
    val outcome = when (result.outcome) {
      is TransportDetection.Outcome.Resolved -> "resolved"
      is TransportDetection.Outcome.NeedsPick -> "needs-pick"
      TransportDetection.Outcome.None -> "none"
    }
    diagnostics.record(
      "board_probe_completed",
      mapOf(
        "message" to "Board Probe completed",
        "probe_id" to probeId,
        "candidate_count" to result.candidates.size,
        "outcome" to outcome,
        "elapsed_ms" to elapsed(),
      ),
    )
    emitProgress("completed")
    cleanup()
    completeAfterTransportRelease { onComplete(result) }
  }

  private fun fail(code: String, message: String) {
    if (finished) return
    diagnostics.record(
      "board_probe_failed",
      mapOf("message" to message, "probe_id" to probeId, "code" to code, "elapsed_ms" to elapsed()),
    )
    emitProgress("failed")
    cleanup()
    completeAfterTransportRelease { onError(code, message) }
  }

  fun cancel(reason: String = "cancelled") {
    if (finished) return
    recordProbeDiagnostic(
      "board_probe_cancelled",
      mapOf(
        "message" to "Board Probe cancelled",
        "reason" to reason,
      ),
    )
    cleanup()
  }

  private fun cleanup() {
    finished = true
    cancelStep()
    sessionTransport.disconnect()
    sessionTransport.close()
  }

  private fun armStep(delayMs: Long, action: () -> Unit) {
    cancelStep()
    stepTimeout = scheduler.postDelayed(delayMs) {
      stepTimeout = null
      if (!finished) action()
    }
  }

  private fun cancelStep() {
    stepTimeout?.cancel()
    stepTimeout = null
  }

  private fun completeAfterTransportRelease(action: () -> Unit) {
    scheduler.postDelayed(DETECT_TRANSPORT_RELEASE_DELAY_MS, action)
  }

  private fun probePayload(transport: BoardTransport): ByteArray = when (transport) {
    BoardTransport.Direct -> byteArrayOf(
      COMM_CUSTOM_APP_DATA.toByte(),
      REFLOAT_MAGIC.toByte(),
      REFLOAT_GET_ALLDATA.toByte(),
      2,
    )
    is BoardTransport.Can -> byteArrayOf(
      COMM_FORWARD_CAN.toByte(),
      transport.canId.toByte(),
      COMM_CUSTOM_APP_DATA.toByte(),
      REFLOAT_MAGIC.toByte(),
      REFLOAT_GET_ALLDATA.toByte(),
      2,
    )
  }

  private fun bmsProbePayload(transport: BoardTransport): ByteArray = when (transport) {
    BoardTransport.Direct -> byteArrayOf(COMM_BMS_GET_VALUES.toByte())
    is BoardTransport.Can -> byteArrayOf(
      COMM_FORWARD_CAN.toByte(),
      transport.canId.toByte(),
      COMM_BMS_GET_VALUES.toByte(),
    )
  }

  private fun fwVersionPayload(transport: BoardTransport): ByteArray = when (transport) {
    BoardTransport.Direct -> byteArrayOf(COMM_FW_VERSION.toByte())
    is BoardTransport.Can -> byteArrayOf(
      COMM_FORWARD_CAN.toByte(),
      transport.canId.toByte(),
      COMM_FW_VERSION.toByte(),
    )
  }

  private fun forwardedForCurrent(payload: ByteArray): Boolean {
    val transport = current
    return transport is BoardTransport.Can && payload.size >= 2 && (payload[1].toInt() and 0xff) == transport.canId
  }
}
