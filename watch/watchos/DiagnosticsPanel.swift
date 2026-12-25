import SwiftUI

/// @parity /watch/wearos/src/main/java/app/vescape/wear/DiagnosticsScreen.kt `DiagnosticsScreen`
struct DiagnosticsPanel: View {
  @ObservedObject var link: PhoneLink
  var interactionEnabled: Bool = true

  var body: some View {
    TimelineView(.periodic(from: .now, by: 1)) { context in
      ScrollView {
        VStack(alignment: .leading, spacing: 1) {
#if DEBUG
          Button("Spike Harness") {
            WatchSpikeNavigation.shared.open()
          }
          .font(WatchTypography.ui(size: 11))
          .buttonStyle(.bordered)
          .padding(.bottom, 4)
#endif
          row("link", link.statusLabel)
          row("age", link.lastFrameAt.map { String(format: "%.1fs", context.date.timeIntervalSince($0)) } ?? WatchGauge.dash)
          row("rx", String(format: "%.1f / %.1f Hz", link.receivedHz, link.appliedHz))
          row("battery board", link.lastBattery?.boardName ?? "--")
          row("battery", link.lastBattery?.text ?? "--")
          row("battery age", link.lastBattery?.ageLabel(now: context.date) ?? "<1h / unknown")
          row("frames", "\(link.diagnostics.framesDecoded)")
          if link.diagnostics.decodeFailures > 0 {
            row("decode fails", "\(link.diagnostics.decodeFailures)", value: Palette.warning)
          }
          row("nav arrow", link.settings.navArrowEnabled ? "on" : "off")
          row("move", link.settings.boardMoveStrengthPercent.map { "\($0)%" } ?? WatchGauge.dash)
          row("route", link.route.map { "\($0.points.count) pts" } ?? WatchGauge.dash)
          row("weather", link.weather == nil ? WatchGauge.dash : (link.freshWeather() == nil ? "stale" : "fresh"))
          row("lights", lightLabel(link.board.lightsEnabled))
          row("headlight", lightLabel(link.board.headlightsEnabled))
          row("lights ctrl", link.board.lightsControllable ? "yes" : "no")

          Divider().padding(.vertical, 3)

          if link.diagnostics.events.isEmpty {
            Text("no events yet")
              .font(WatchTypography.ui(size: 12))
              .foregroundStyle(Palette.dimText)
          } else {
            ForEach(Array(link.diagnostics.events.enumerated()), id: \.offset) { _, event in
              eventLine(event)
            }
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, Rim.innerInset)
      }
      .disabled(!interactionEnabled)
    }
  }

  /// @parity /watch/wearos/src/main/java/app/vescape/wear/DiagnosticsScreen.kt `boardLightLabel`
  private func lightLabel(_ value: Bool?) -> String {
    switch value {
    case true: return "on"
    case false: return "off"
    case nil: return WatchGauge.dash
    }
  }

  private func eventLine(_ event: WatchDiagnosticEvent) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 4) {
      Text(watchFormatClock(event.atMs, timeFormat: link.settings.timeFormat, withSeconds: true))
        .monospacedDigit()
        .foregroundStyle(Palette.dimText)
      Text(event.text)
        .foregroundStyle(event.warn ? Palette.warning : Palette.secondaryText)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .font(WatchTypography.ui(size: 11))
  }

  private func row(_ label: String, _ text: String, value: Color = Palette.primaryText) -> some View {
    HStack(spacing: 3) {
      Text(label).foregroundStyle(Palette.secondaryText)
      Spacer(minLength: 2)
      Text(text).monospacedDigit().foregroundStyle(value)
    }
    .font(WatchTypography.ui(size: 12))
  }

}
