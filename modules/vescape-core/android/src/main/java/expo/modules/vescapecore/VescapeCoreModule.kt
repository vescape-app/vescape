package expo.modules.vescapecore

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import app.vescape.core.connection.BoardConnectOrigin
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.vescapecore.alerts.AlertTestSession
import expo.modules.vescapecore.alerts.MySounds
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import expo.modules.vescapecore.breakers.BreakerCoordinator
import expo.modules.vescapecore.connection.BoardDiscovery
import expo.modules.vescapecore.connection.BoardSessionLaunch
import expo.modules.vescapecore.connection.buildSessionConfig
import expo.modules.vescapecore.connection.createBoardLinkFlow
import expo.modules.vescapecore.connection.readPhoneBattery
import expo.modules.vescapecore.database.DatabaseRestoreCoordinator
import expo.modules.vescapecore.diagnostics.UnexpectedNativeError
import expo.modules.vescapecore.externalbattery.ExternalBatterySessionManager
import expo.modules.vescapecore.location.LegalPolicyCoordinator
import expo.modules.vescapecore.notices.RideNotices
import expo.modules.vescapecore.recording.DebugRecordingStore
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.recording.StorageOutageEventBridge
import expo.modules.vescapecore.replay.ReplayRecording
import expo.modules.vescapecore.replay.ReplayRecordings
import expo.modules.vescapecore.replay.SimulatedBoard
import expo.modules.vescapecore.riderprofiles.RiderStatsSender
import expo.modules.vescapecore.runtime.FrontendOwner
import expo.modules.vescapecore.runtime.FrontendVisibility
import expo.modules.vescapecore.runtime.SessionEventRouter
import expo.modules.vescapecore.service.BoardConnects
import expo.modules.vescapecore.service.BoardSessionHost
import expo.modules.vescapecore.service.BoardStartRequest
import expo.modules.vescapecore.service.CompanionPresence
import expo.modules.vescapecore.service.ReplaySpec
import expo.modules.vescapecore.service.SessionConfig
import expo.modules.vescapecore.serviceconfig.ServiceConfigCoordinator
import expo.modules.vescapecore.splash.LaunchSplash
import expo.modules.vescapecore.sync.SyncCoordinator
import expo.modules.vescapecore.telemetry.AppDataRepository
import expo.modules.vescapecore.telemetry.MaintenanceRunner
import expo.modules.vescapecore.virtualboard.VirtualBoardError
import expo.modules.vescapecore.virtualboard.VirtualBoards
import expo.modules.vescapecore.virtualboard.isVirtualBoardId
import expo.modules.vescapecore.watch.WatchLastBatteryPusher
import expo.modules.vescapecore.watch.WatchRideNoticePusher
import expo.modules.vescapecore.watch.WatchRouteMirror
import expo.modules.vescapecore.weather.WeatherAlertLine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicBoolean

/**
 * @parity /modules/vescape-core/ios/VescapeCoreModule.swift
 */
@SuppressLint("MissingPermission")
class VescapeCoreModule : VescapeModuleBase() {
  private val boardDiscoveryInstance = lazy {
    BoardDiscovery(appCtx, mainHandler, object : BoardDiscovery.Listener {
      override fun onDevice(device: Map<String, Any?>) = emitIfObserved("onDevice", device)
      override fun onDeviceLost(id: String) = emitIfObserved("onDeviceLost", mapOf("id" to id))
      override fun onFailure(message: String) = emitIfObserved("onError", mapOf("message" to message))
      override fun onStateChanged() = liveStateListener()
    })
  }
  private val boardDiscovery by boardDiscoveryInstance
  private val boardLinkFlow by lazy {
    createBoardLinkFlow(context, mainHandler) { sendEvent("onBoardProbeProgress", it) }
  }
  private val liveStatePostPending = AtomicBoolean(false)

  override fun definition() = ModuleDefinition {
    Name("VescapeCore")

    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeCoreEvents`
    observeEvents(*CORE_EVENTS)

    OnCreate {
      FrontendOwner.shared.attach(this@VescapeCoreModule, ::attachSharedCallbacks)
      LegalPolicyCoordinator.get(context)
      BreakerCoordinator.get(context)
      AppStatusCoordinator.get(context).refresh()
      ServiceConfigCoordinator.get(context).refresh()
      RiderStatsSender.get(context).foreground()
      MaintenanceRunner.start(appCtx)
      SyncCoordinator.get(appCtx).start()
      ExternalBatterySessionManager.load(appCtx)
      WatchRideNoticePusher.start(context)
    }

    OnActivityEntersForeground {
      FrontendVisibility.setActive(true)
      AppStatusCoordinator.get(context).refresh()
      ServiceConfigCoordinator.get(context).refresh()
      SyncCoordinator.get(context).requestPull()
      RiderStatsSender.get(context).foreground()
      RideNotices.expireNow()
      BoardSessionHost.resyncRideTogether()
      ExternalBatterySessionManager.setVisible(true)
    }

    OnActivityEntersBackground {
      FrontendVisibility.setActive(false)
      ExternalBatterySessionManager.setVisible(false)
    }

    OnDestroy {
      FrontendOwner.shared.release(this@VescapeCoreModule) {
        SessionEventRouter.shared.unregister(SESSION_ROUTER_KEY, this@VescapeCoreModule)
        BoardSessionHost.freshConfigPersisted = null
        BoardSessionHost.linkConfigUnavailable = null
        BoardSessionHost.linkSessionEnded = null
        BoardSessionHost.emitEvent = null
        BoardSessionHost.liveStateChanged = null
        RecordingStorageFailure.observeOutage(null)
        DatabaseRestoreCoordinator.stopScan = null
        mainHandler.post { BoardConnects.get(appCtx).boardSetupChanged(open = false) }
      }
      AlertTestSession.shared.releasePreview()
      AlertTestSession.shared.stop()
      mainHandler.post { boardLinkFlow.cancel(null, "module_destroyed") }
      if (boardDiscoveryInstance.isInitialized()) mainHandler.post { boardDiscovery.stop() }
      teardownBase()
    }

    Function("scan") { mainHandler.post { boardDiscovery.start() } }
    Function("stopScan") { mainHandler.post { boardDiscovery.stop() } }
    // @parity /modules/vescape-core/src/index.ts `setBoardSetupOpen`
    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `setBoardSetupOpen`
    Function("setBoardSetupOpen") { open: Boolean ->
      mainHandler.post { BoardConnects.get(appCtx).boardSetupChanged(open) }
    }
    Function("exitApp") { BoardSessionHost.exitApp(appCtx) }

    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `hideLaunchSplash`
    AsyncFunction("hideLaunchSplash") { LaunchSplash.hide() }.runOnQueue(Queues.MAIN)

    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `refreshLocationDemand`
    Function("refreshLocationDemand") { refreshLocationDemand() }

    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `setWatchRouteSpanM`
    Function("setWatchRouteSpanM") { spanM: Double? ->
      WatchRouteMirror.viewportSpanM = spanM
    }

    Function("setTelemetryRecordingEnabled") { enabled: Boolean ->
      BoardSessionHost.setTelemetryRecordingEnabled(appCtx, enabled)
    }
    Function("setBmsSeriesFocused") { focused: Boolean ->
      BoardSessionHost.setBmsSeriesFocused(focused)
    }
    Function("setFocusedSeriesMetrics") { metrics: List<String> ->
      BoardSessionHost.setFocusedSeriesMetrics(metrics)
    }
    Function("setLiveSeriesMetrics") { metrics: List<String> ->
      BoardSessionHost.setLiveSeriesMetrics(metrics)
    }
    Function("reloadAlertRules") {
      BoardSessionHost.reloadAlertRules(appCtx)
    }
    Function("previewAlertSound") { spec: String ->
      BoardSessionHost.previewAlertSound(appCtx, spec)
    }
    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `previewWeatherAlert`
    // @parity /modules/vescape-core/src/index.ts `previewWeatherAlert`
    Function("previewWeatherAlert") { kind: String, leadMinutes: Int, percent: Int? ->
      WeatherAlertLine.preview(kind, leadMinutes, percent)?.let {
        BoardSessionHost.previewWeatherAlert(appCtx, it)
      }
    }
    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `playPackSound`
    Function("playPackSound") { pack: String, slot: String ->
      BoardSessionHost.playPackSound(appCtx, pack, slot)
    }
    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `mySounds`
    AsyncFunction("mySounds") { MySounds.state(appCtx) }
    AsyncFunction("importMySound") { uri: String, name: String -> MySounds.import(appCtx, uri, name) }
    AsyncFunction("renameMySound") { id: String, name: String -> MySounds.rename(appCtx, id, name) }
    AsyncFunction("deleteMySound") { id: String -> MySounds.delete(appCtx, id) }
    AsyncFunction("setSoundOverride") { slot: String, id: String? -> MySounds.setOverride(appCtx, slot, id) }
    Function("getAlertSounds") { BoardSessionHost.alertSoundPresets() }
    Function("startGeigerSimulation") { spec: String, rangeDepth: Double ->
      AlertTestSession.shared.startGeigerSimulation(appCtx, spec, rangeDepth)
    }
    Function("stopGeigerSimulation") { AlertTestSession.shared.stopGeigerSimulation() }
    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `startAlertTest`
    // @parity /modules/vescape-core/src/index.ts `startAlertTest`
    Function("startAlertTest") { rules: List<Map<String, Any?>> ->
      AlertTestSession.shared.start(appCtx, rules)
    }
    Function("updateAlertTest") { value: Double -> AlertTestSession.shared.update(value) }
    Function("stopAlertTest") { AlertTestSession.shared.stop() }

    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `getPhoneBatteryLevel`
    // @parity /modules/vescape-core/src/index.ts `getPhoneBatteryLevel`
    AsyncFunction("getPhoneBatteryLevel") { readPhoneBattery(context) }

    Function("getLiveState") {
      liveStateWithScan(BoardSessionHost.currentLiveState(appCtx))
    }

    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `getGroundClearanceTilt`
    // @parity /modules/vescape-core/src/index.ts `getGroundClearanceTilt`
    AsyncFunction("getGroundClearanceTilt") {
      BoardSessionHost.currentGroundClearanceTilt()
    }.runOnQueue(Queues.MAIN)

    Function("setSelectedBoard") { boardId: String? ->
      val connects = BoardConnects.get(appCtx)
      val ticket = connects.selection.nextTicket()
      withStorageWrite("setting_save", message = "Could not select Board") {
        runBlocking { connects.selection.store(ticket, boardId) }
      }
      connects.boardSelected(boardId)
      WatchLastBatteryPusher.push(context)
      CompanionPresence.refreshForSelectedBoard(appCtx)
    }

    AsyncFunction("selectBoard") Coroutine { boardId: String -> selectBoard(boardId) }
    AsyncFunction("stopBoard") Coroutine { ->
      val stopped = CompletableDeferred<Unit>()
      BoardConnects.get(appCtx).stop(byRider = true) { stopped.complete(Unit) }
      stopped.await()
    }
    AsyncFunction("powerOffBoard") Coroutine { ->
      val outcome = CompletableDeferred<String>()
      BoardSessionHost.powerOffBoard { result -> outcome.complete(result.wireValue) }
      outcome.await()
    }
    AsyncFunction("probeBoardLink") Coroutine { bleId: String, probeId: String ->
      probeBoardLink(bleId, probeId)
    }
    AsyncFunction("finalizeBoardLink") Coroutine {
      probeId: String, boardId: String, bleId: String, candidate: Map<String, Any?> ->
      finalizeBoardLink(probeId, boardId, bleId, candidate)
    }
    Function("cancelBoardProbe") { probeId: String ->
      mainHandler.post { boardLinkFlow.cancel(probeId, "js_cancelled") }
    }

    Function("setDebugRecordingEnabled") { enabled: Boolean ->
      BoardSessionLaunch.requestedDebugRecordingEnabled = enabled
    }
    AsyncFunction("listDebugRecordings") Coroutine { ->
      withContext(Dispatchers.IO) {
        try {
          DebugRecordingStore(appCtx).list()
        } catch (error: CancellationException) {
          throw error
        } catch (error: Exception) {
          UnexpectedNativeError.report("debug_recording_list", "file_metadata_failed", error)
          throw CodedException("ERR_LIST_DEBUG_RECORDINGS", error.message, error)
        }
      }
    }
    AsyncFunction("listBundledDebugFixtures") Coroutine { ->
      withContext(Dispatchers.IO) {
        try {
          ReplayRecordings.listBundled(appCtx)
        } catch (error: CancellationException) {
          throw error
        } catch (error: Exception) {
          throw CodedException("ERR_LIST_BUNDLED_FIXTURES", error.message, error)
        }
      }
    }
    AsyncFunction("exportDebugRecording") Coroutine { name: String ->
      withContext(Dispatchers.IO) {
        try {
          DebugRecordingStore(appCtx).export(name)
        } catch (error: CancellationException) {
          throw error
        } catch (error: Exception) {
          UnexpectedNativeError.report("debug_recording_export", "file_copy_failed", error)
          throw CodedException("ERR_EXPORT_DEBUG_RECORDING", error.message, error)
        }
      }
    }
    AsyncFunction("deleteDebugRecording") Coroutine { name: String ->
      withContext(Dispatchers.IO) {
        try {
          DebugRecordingStore(appCtx).delete(name)
        } catch (error: CancellationException) {
          throw error
        } catch (error: Exception) {
          UnexpectedNativeError.report("debug_recording_delete", "file_delete_failed", error)
          throw CodedException("ERR_DELETE_DEBUG_RECORDING", error.message, error)
        }
      }
    }
    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `startDebugReplay`
    // @parity /modules/vescape-core/src/index.ts `DebugReplayOptions`
    AsyncFunction("startDebugReplay") Coroutine { name: String, options: Map<String, Any?>? ->
      startDebugReplay(name, options)
    }
    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `getVirtualHubSettings`
    // @parity /modules/vescape-core/src/index.ts `VirtualHubSettings`
    Function("getVirtualHubSettings") { VirtualBoards.settings(context).toBridge() }
    Function("setVirtualHubMetroHost") { host: String? ->
      val previousUrl = VirtualBoards.settings(context).url
      val updated = VirtualBoards.setMetroHost(context, host)
      if (updated.url != previousUrl) BoardSessionHost.refreshVirtualWorld()
      updated.toBridge()
    }
    Function("setVirtualHubOverrideUrl") { url: String? ->
      val previousUrl = VirtualBoards.settings(context).url
      val updated = VirtualBoards.setOverrideUrl(context, url)
        ?: throw CodedException(
          "INVALID_VIRTUAL_HUB_URL",
          "Virtual Hub address must be an http(s) URL with no query",
          null,
        )
      if (updated.url != previousUrl) BoardSessionHost.refreshVirtualWorld()
      updated.toBridge()
    }
    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `getVirtualHeading`
    // @parity /modules/vescape-core/src/index.ts `getVirtualHeading`
    Function("getVirtualHeading") { BoardSessionHost.currentVirtualHeadingDeg() }
    AsyncFunction("stopDebugReplay") Coroutine { ->
      val stopped = CompletableDeferred<Unit>()
      BoardConnects.get(appCtx).stop(byRider = false) { stopped.complete(Unit) }
      stopped.await()
    }
    Function("getDebugReplayState") { debugReplayStateMap {} }
    Function("setDebugReplayPaused") { paused: Boolean -> debugReplayStateMap { it.setPaused(paused) } }
    Function("setDebugReplayLoop") { loop: Boolean -> debugReplayStateMap { it.setLoop(loop) } }
    Function("dropDebugReplayLink") { debugReplayStateMap { it.dropLink() } }
  }

  // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `attachSharedCallbacks`
  private fun attachSharedCallbacks() {
    SessionEventRouter.shared.register(SESSION_ROUTER_KEY, this, SESSION_EVENTS) { name, body ->
      // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `sendAppDataChanged`
      if (name == "onAppDataChanged") {
        mainHandler.post { sendEvent(name, body) }
      } else {
        emitIfObserved(name, body)
      }
    }
    BoardSessionHost.emitEvent = SessionEventRouter.shared::dispatch
    // @parity /modules/vescape-core/ios/VescapeCoreModule.swift `attachToCoordinator`
    BoardSessionHost.liveStateChanged = liveStateListener
    DatabaseRestoreCoordinator.stopScan = {
      if (boardDiscoveryInstance.isInitialized()) boardDiscovery.stop()
    }
    val storageOutageEvents = StorageOutageEventBridge(
      shouldEmit = { shouldEmitToFrontend("onLiveState") },
      emit = { postLiveState(BoardSessionHost::storageUnavailableLiveState) },
    )
    RecordingStorageFailure.observeOutage(storageOutageEvents::onOutage)
  }

  private val liveStateListener: () -> Unit = {
    if (shouldEmitToFrontend("onLiveState") && liveStatePostPending.compareAndSet(false, true)) {
      BoardSessionHost.appDataScope.launch {
        val ctx = appContext.reactContext?.applicationContext
        if (ctx == null) {
          liveStatePostPending.set(false)
          return@launch
        }
        val settings = AppDataRepository.get(ctx).getTypedSettings()
        BoardSessionHost.cachedSettings = settings
        mainHandler.post {
          liveStatePostPending.set(false)
          if (shouldEmitToFrontend("onLiveState")) {
            val state = BoardSessionHost.liveStateSnapshot(settings, includeRecent = false)
            sendEvent("onLiveState", liveStateWithScan(state))
          }
        }
      }
    }
  }

  private fun postLiveState(build: () -> Map<String, Any?>) {
    if (!shouldEmitToFrontend("onLiveState")) return
    mainHandler.post {
      if (shouldEmitToFrontend("onLiveState")) sendEvent("onLiveState", liveStateWithScan(build()))
    }
  }

  private fun liveStateWithScan(state: Map<String, Any?>): Map<String, Any?> =
    state + mapOf(
      "scan" to mapOf(
        "phase" to boardDiscovery.phase,
        "devices" to emptyList<Map<String, Any?>>(),
        "error" to boardDiscovery.error,
      ),
    )

  private fun refreshLocationDemand() {
    val hasFine = ContextCompat.checkSelfPermission(context, android.Manifest.permission.ACCESS_FINE_LOCATION) ==
      PackageManager.PERMISSION_GRANTED
    if (!hasFine) {
      sendEvent("onError", mapOf("message" to "Location permission not granted"))
      return
    }
    BoardSessionHost.startGpsMonitoring(appCtx)
  }

  /**
   * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `selectBoard`
   */
  private suspend fun selectBoard(boardId: String) {
    val begun = CompletableDeferred<Unit>()
    val connects = BoardConnects.get(appCtx)
    var ticket = 0L
    connects.start(
      BoardStartRequest(
        BoardConnectOrigin.Rider,
        boardId,
        onLoading = { ticket = connects.selection.nextTicket() },
        load = {
          withStorageWrite("setting_save", message = "Could not select Board") {
            connects.selection.store(ticket, boardId)
          }
          WatchLastBatteryPusher.push(appCtx)
          CompanionPresence.refreshForSelectedBoard(appCtx)
          buildSessionConfig(appCtx, boardId, BoardSessionLaunch.requestedDebugRecordingEnabled)
        },
        onBegun = { begun.complete(Unit) },
        onRejected = { code, message -> begun.completeExceptionally(CodedException(code, message, null)) },
        onError = { _, message -> emitIfObserved("onError", mapOf("message" to message)) },
      ),
    )
    begun.await()
  }

  private suspend fun startDebugReplay(name: String, options: Map<String, Any?>?) {
    val result = CompletableDeferred<Unit>()
    val fail = { code: String, message: String ->
      result.completeExceptionally(CodedException(code, message, null))
      Unit
    }
    BoardConnects.get(appCtx).start(
      BoardStartRequest(
        BoardConnectOrigin.Replay,
        load = { onBoardKnown -> replayConfig(name, options, onBoardKnown) },
        onRejected = fail,
        onSuccess = { result.complete(Unit) },
        onError = fail,
      ),
    )
    result.await()
  }

  private suspend fun replayConfig(
    name: String,
    options: Map<String, Any?>?,
    onBoardKnown: (String) -> Unit,
  ): SessionConfig {
    val boardId = AppDataRepository.get(appCtx).getTypedSettings().selectedBoardId
      ?: throw CodedException("ERR_NO_BOARD", "Replay runs as the selected Board: select one first", null)
    onBoardKnown(boardId)
    return try {
      val recording = ReplayRecording.parse(name, ReplayRecordings.read(appCtx, name))
      buildSessionConfig(appCtx, boardId, recordingEnabled = false, hardware = recording.hardware)
        .copy(
          replay = ReplaySpec(
            recording = recording,
            warmupMs = ((options?.get("warmupMs") as? Number)?.toLong() ?: 0L).coerceIn(0L, recording.durationMs),
            loop = options?.get("loop") as? Boolean ?: false,
          ),
        )
    } catch (error: CancellationException) {
      throw error
    } catch (error: Exception) {
      throw CodedException("ERR_START_DEBUG_REPLAY", error.message, error)
    }
  }

  /**
   * @parity /modules/vescape-core/ios/VescapeCoreModule.swift `debugReplayStateMap`
   */
  private fun debugReplayStateMap(control: (SimulatedBoard) -> Unit): Map<String, Any?>? =
    BoardSessionHost.onMainSync {
      BoardSessionHost.replayPlayback()?.let { board ->
        control(board)
        val state = board.state()
        mapOf(
          "recording" to state.recording,
          "positionMs" to state.positionMs,
          "durationMs" to state.durationMs,
          "paused" to state.paused,
          "loop" to state.loop,
          "linked" to state.linked,
        )
      }
    }

  private suspend fun probeBoardLink(bleId: String, probeId: String): Map<String, Any?> {
    if (bleId.isBlank()) throw IllegalArgumentException("Board Probe needs a BLE peripheral id")
    if (probeId.isBlank()) throw IllegalArgumentException("Board Probe needs a probe id")
    val virtual = isVirtualBoardId(bleId)
    if (!virtual && !BluetoothAdapter.checkBluetoothAddress(bleId)) {
      throw IllegalArgumentException("Board Probe needs a BLE peripheral id")
    }
    if (virtual && !VirtualBoards.settings(appCtx).available) {
      throw CodedException(VirtualBoardError.UNAVAILABLE, VirtualBoardError.UNAVAILABLE_MESSAGE, null)
    }
    return awaitBoardLink { onResult, onError -> boardLinkFlow.probe(probeId, bleId, onResult, onError) }
  }

  private suspend fun finalizeBoardLink(
    probeId: String,
    boardId: String,
    bleId: String,
    rawCandidate: Map<String, Any?>,
  ): Map<String, Any?> = awaitBoardLink { onLinked, onError ->
    boardLinkFlow.finalize(probeId, boardId, bleId, rawCandidate["transport"], onLinked, onError)
  }

  private suspend fun awaitBoardLink(
    start: (onResult: (Map<String, Any?>) -> Unit, onError: (String, String) -> Unit) -> Unit,
  ): Map<String, Any?> {
    val result = CompletableDeferred<Map<String, Any?>>()
    mainHandler.post {
      start(
        { result.complete(it) },
        { code, message -> result.completeExceptionally(CodedException(code, message, null)) },
      )
    }
    return result.await()
  }

  private companion object {
    const val SESSION_ROUTER_KEY = "core"
    val CORE_EVENTS = arrayOf(
      "onDevice",
      "onDeviceLost",
      "onError",
      "onLiveState",
      "onLiveTick",
      "onLiveSeries",
      "onFocusedSeries",
      "onBms",
      "onBmsSeries",
      "onLocation",
      "onVirtualHeading",
      "onBoardProbeProgress",
      "onAppDataChanged",
    )
    val SESSION_EVENTS = setOf(
      "onDevice",
      "onDeviceLost",
      "onError",
      "onLiveTick",
      "onLiveSeries",
      "onFocusedSeries",
      "onBms",
      "onBmsSeries",
      "onLocation",
      "onVirtualHeading",
      "onAppDataChanged",
    )
  }
}
