#if DEBUG
import SwiftUI

struct WatchSpikeScreen: View {
  @StateObject private var harness = WatchSpikeHarness()
  @Environment(\.isLuminanceReduced) private var isLuminanceReduced
  @Environment(\.scenePhase) private var scenePhase

  var body: some View {
    TimelineView(.periodic(from: .now, by: isLuminanceReduced ? 15 : 1)) { context in
      content
        .onChange(of: context.date) { _, _ in
          if harness.isRunning {
            harness.refreshSnapshot()
          }
        }
    }
    .onChange(of: scenePhase) { _, phase in
      harness.handleScenePhaseChanged(isBackground: phase != .active)
    }
  }

  private var content: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 6) {
        headerSection
        controlsSection
        if !isLuminanceReduced {
          WatchSpikeBleSection(ble: harness.ble)
          cuesSection
          fileTransferSection
        }
        primaryMetricsSection
        if !isLuminanceReduced {
          if harness.hasPreRunLiveData, harness.lastSavedRun != nil {
            liveBoardCheckSection(harness.snapshot)
          }
          exportSection
          if let previous = harness.previousSavedRun {
            metricsSection(previous, title: "Previous Run", showSavedTime: true)
            Button("Export Previous Run") {
              harness.sendAndLogSummary(previous, label: WatchSpikeExportKind.previousRun.label)
            }
            .font(WatchTypography.ui(size: 11))
            .buttonStyle(.bordered)
          }
        }
      }
      .padding(.horizontal, 6)
      .padding(.bottom, 16)
    }
    .background(Color.black)
  }

  @ViewBuilder
  private var primaryMetricsSection: some View {
    if harness.isRunning {
      metricsSection(
        harness.snapshot,
        title: "Live Run",
        showSavedTime: false,
        storageError: harness.storageError
      )
    } else if harness.hasSessionRun {
      metricsSection(
        harness.snapshot,
        title: "Finished Run",
        showSavedTime: true,
        storageError: harness.storageError
      )
    } else if let saved = harness.lastSavedRun {
      metricsSection(
        saved,
        title: saved.isRunning ? "Recovered Run (Unfinished)" : "Last Saved Run",
        showSavedTime: true,
        storageError: harness.storageError
      )
    } else {
      metricsSection(
        harness.snapshot,
        title: "Live Status (Not Started)",
        showSavedTime: false,
        storageError: harness.storageError
      )
    }
  }

  private var headerSection: some View {
    HStack {
      Text("Spike #842")
        .font(WatchTypography.ui(size: 13, weight: .semibold))
        .foregroundStyle(isLuminanceReduced ? Palette.ambientText : Palette.primaryText)
      Spacer()
      if !harness.isRunning && !isLuminanceReduced {
        Button("Close") {
          harness.ble.stopScan()
          WatchSpikeNavigation.shared.close()
        }
        .font(WatchTypography.ui(size: 11))
        .buttonStyle(.bordered)
      }
    }
  }

  private var controlsSection: some View {
    VStack(spacing: 4) {
      Button(action: { harness.isRunning ? harness.stopRun() : harness.startRun() }) {
        Text(harness.isRunning ? "Stop Run" : "Start Run")
          .font(WatchTypography.ui(size: 13, weight: .semibold))
          .frame(maxWidth: .infinity)
      }
      .buttonStyle(.borderedProminent)
      .tint(harness.isRunning ? Palette.critical : Palette.battery)
    }
  }

  private var cuesSection: some View {
    VStack(alignment: .leading, spacing: 2) {
      sectionHeader("Cues (every \(Int(WatchSpikeHarness.cueIntervalSeconds))s)")
      Toggle("Beep (AVAudio)", isOn: $harness.beepEnabled)
        .font(WatchTypography.ui(size: 11))
      Toggle("Haptic", isOn: $harness.hapticEnabled)
        .font(WatchTypography.ui(size: 11))
    }
  }

  private var fileTransferSection: some View {
    VStack(alignment: .leading, spacing: 4) {
      sectionHeader("Phone File Transfer")
      Button(harness.isSendingFile ? "Generating..." : "Send 4 MB File") {
        harness.sendTestFile()
      }
      .font(WatchTypography.ui(size: 11))
      .buttonStyle(.bordered)
      .disabled(harness.isSendingFile)
    }
  }

  private func liveBoardCheckSection(_ snap: WatchSpikeRunSnapshot) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      sectionHeader("Live Status (Not Started)")
      row("board", snap.boardName ?? "--")
      row("transport", snap.transportLabel ?? "--")
      row("tap->verify", snap.connectVerifyMs.map { "\($0)ms" } ?? "--")
      if let fw = snap.firmwareVersion {
        Text("fw: \(fw)")
          .font(WatchTypography.ui(size: 10))
          .foregroundStyle(Palette.secondaryText)
      }
      if let cid = snap.controllerId {
        Text(cid)
          .font(WatchTypography.mono(size: 10))
          .foregroundStyle(Palette.primaryText)
          .fixedSize(horizontal: false, vertical: true)
      }
      if snap.fileSizeBytes != nil || snap.fileStatus != "idle" {
        row("file", snap.fileStatus)
        row(
          "file sz/ack",
          "\(WatchSpikeFormatting.bytes(snap.fileSizeBytes)) / \(snap.fileAckMs.map { "\($0)ms" } ?? "--")"
        )
      }
      if let err = snap.lastError {
        Text("err: \(err)")
          .font(WatchTypography.ui(size: 10))
          .foregroundStyle(Palette.warning)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  private func metricsSection(
    _ snap: WatchSpikeRunSnapshot,
    title: String,
    showSavedTime: Bool,
    storageError: String? = nil
  ) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      sectionHeader(title)
      if showSavedTime {
        row("saved at", WatchSpikeFormatting.wallTime(ms: snap.savedAtWallMs))
      }
      row("elapsed", WatchSpikeFormatting.duration(ms: snap.elapsedMs))
      row("workout", snap.workoutState)
      row(
        "ble Hz",
        "\(WatchSpikeFormatting.hz(snap.wholeRunHz)) / \(WatchSpikeFormatting.hz(snap.recentHz))"
      )
      row("frames / to", "\(snap.telemetryCount) / \(snap.telemetryTimeouts)")
      row("ble max gap", WatchSpikeFormatting.gap(ms: snap.longestBleGapMs))
      row("disconnects", "\(snap.bleDisconnectCount)")
      row("forced reconn", "\(snap.bleForcedReconnectCount)")
      row("gps fixes", "\(snap.gpsFixCount)")
      row("gps max gap", WatchSpikeFormatting.gap(ms: snap.longestGpsGapMs))
      row(
        "batt",
        "\(WatchSpikeFormatting.percent(snap.batteryStartPercent)) -> \(WatchSpikeFormatting.percent(snap.batteryCurrentPercent))"
      )
      row("batt / hr", WatchSpikeFormatting.percentPerHour(snap.batteryDrainPerHourPercent))
      row("beep ok/try", "\(snap.beepSucceeded) / \(snap.beepAttempted)")
      if snap.beepFailed > 0 {
        row("beep fail", "\(snap.beepFailed)", color: Palette.warning)
      }
      row("haptic try", "\(snap.hapticAttempted) (att)")
      row("transport", snap.transportLabel ?? "--")
      row("tap->verify", snap.connectVerifyMs.map { "\($0)ms" } ?? "--")
      if let fw = snap.firmwareVersion {
        Text("fw: \(fw)")
          .font(WatchTypography.ui(size: 10))
          .foregroundStyle(Palette.secondaryText)
      }
      VStack(alignment: .leading, spacing: 1) {
        Text("controllerId")
          .font(WatchTypography.ui(size: 10))
          .foregroundStyle(Palette.secondaryText)
        Text(snap.controllerId ?? "--")
          .font(WatchTypography.mono(size: 10))
          .foregroundStyle(Palette.primaryText)
          .fixedSize(horizontal: false, vertical: true)
      }
      row("file", snap.fileStatus)
      row(
        "file sz/ack",
        "\(WatchSpikeFormatting.bytes(snap.fileSizeBytes)) / \(snap.fileAckMs.map { "\($0)ms" } ?? "--")"
      )
      if let err = snap.lastError {
        Text("err: \(err)")
          .font(WatchTypography.ui(size: 10))
          .foregroundStyle(Palette.warning)
          .fixedSize(horizontal: false, vertical: true)
      }
      if let storeErr = storageError, storeErr != snap.lastError {
        Text("save err: \(storeErr)")
          .font(WatchTypography.ui(size: 10))
          .foregroundStyle(Palette.warning)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
  }

  private var exportSection: some View {
    let target = harness.primaryExportSelection
    return VStack(alignment: .leading, spacing: 4) {
      sectionHeader("Export")
      Text("Target: \(target.kind.label) (\(WatchSpikeFormatting.duration(ms: target.snapshot.elapsedMs)))")
        .font(WatchTypography.ui(size: 10))
        .foregroundStyle(Palette.secondaryText)
      Button("Export \(target.kind.label)") {
        harness.sendAndLogSummary()
      }
      .font(WatchTypography.ui(size: 11))
      .buttonStyle(.bordered)
      if harness.hasPreRunLiveData, harness.lastSavedRun != nil {
        Button("Export Live Status") {
          harness.sendAndLogSummary(harness.snapshot, label: WatchSpikeExportKind.liveStatus.label)
        }
        .font(WatchTypography.ui(size: 11))
        .buttonStyle(.bordered)
      }
      if let note = harness.summaryDeliveryNote {
        Text(note)
          .font(WatchTypography.ui(size: 10))
          .foregroundStyle(Palette.secondaryText)
      }
    }
  }

  private func sectionHeader(_ text: String) -> some View {
    Text(text)
      .font(WatchTypography.ui(size: 11, weight: .semibold))
      .foregroundStyle(Palette.speed)
      .padding(.top, 4)
  }

  private func row(_ label: String, _ value: String, color: Color = Palette.primaryText) -> some View {
    HStack(spacing: 4) {
      Text(label)
        .foregroundStyle(Palette.secondaryText)
      Spacer(minLength: 2)
      Text(value)
        .monospacedDigit()
        .foregroundStyle(isLuminanceReduced ? Palette.ambientText : color)
        .lineLimit(1)
    }
    .font(WatchTypography.ui(size: 11))
  }
}

private struct WatchSpikeBleSection: View {
  @ObservedObject var ble: WatchSpikeBleClient

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text("Board BLE (\(ble.bluetoothStateLabel))")
        .font(WatchTypography.ui(size: 11, weight: .semibold))
        .foregroundStyle(Palette.speed)
        .padding(.top, 4)
      HStack(spacing: 4) {
        Button(ble.isScanning ? "Stop Scan" : "Scan NUS") {
          ble.isScanning ? ble.stopScan() : ble.startScan()
        }
        .font(WatchTypography.ui(size: 11))
        .buttonStyle(.bordered)
        Text(ble.connectionState.rawValue)
          .font(WatchTypography.ui(size: 11))
          .foregroundStyle(Palette.secondaryText)
      }
      if !ble.discoveredBoards.isEmpty {
        ForEach(ble.discoveredBoards) { board in
          Button {
            ble.selectAndConnect(boardId: board.id)
          } label: {
            HStack {
              Text(board.name)
                .lineLimit(1)
                .foregroundStyle(ble.selectedBoardId == board.id ? Palette.battery : Palette.primaryText)
              Spacer(minLength: 4)
              Text("\(board.rssi)")
                .font(WatchTypography.mono(size: 10))
                .foregroundStyle(Palette.secondaryText)
            }
            .font(WatchTypography.ui(size: 11))
          }
          .buttonStyle(.bordered)
        }
      } else if ble.isScanning {
        Text("Scanning for VESC NUS...")
          .font(WatchTypography.ui(size: 11))
          .foregroundStyle(Palette.dimText)
      }
    }
  }
}
#endif
