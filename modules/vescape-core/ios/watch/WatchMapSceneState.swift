import Foundation

/// @parity /watch/wearos/src/main/java/app/vescape/wear/WatchMapSceneState.kt
struct WatchMapSceneState {
  let navigation: WatchMapNavigation?
  var hasNavigation: Bool { navigation != nil }
  let nearTarget: Bool
  var drawRoute: Bool { hasNavigation && !nearTarget }
  let notice: WatchRouteNotice?
  let drawMap: Bool
  let drawStreetMap: Bool
  let destinationPin: WatchMapPosition?
  let destinationPinFailed: Bool
  let target: WatchMapTarget
  private let telemetryTrailEnabled: Bool
  private let telemetryGroupEnabled: Bool
  private let telemetryRouteEnabled: Bool
  private let mapGaugesAlpha: Double

  init(
    frame: WatchFrame,
    routeId: UInt32?,
    routeStatus: WatchRouteStatus?,
    group: WatchRideTogether?,
    ambient: Bool,
    telemetryTrailEnabled: Bool,
    telemetryGroupEnabled: Bool,
    telemetryRouteEnabled: Bool,
    streetMapEnabled: Bool,
    mapGaugesPercent: Int,
    directionPoint: WatchDirectionPoint? = nil
  ) {
    let hasNavigation = frame.navBearingDeg != nil && frame.navDistanceM != nil && routeStatus?.canDraw(receivedRouteId: routeId) != false
    if hasNavigation, let bearing = frame.navBearingDeg, let distance = frame.navDistanceM {
      navigation = WatchMapNavigation(bearingDeg: bearing, distanceM: distance)
    } else {
      navigation = nil
    }
    nearTarget = directionPoint?.nearTarget == true
    notice = routeStatus?.notice(receivedRouteId: routeId, hasPosition: frame.navBearingDeg != nil && frame.navDistanceM != nil && frame.riderEastM != nil && frame.riderNorthM != nil)
    drawMap = !ambient
    drawStreetMap = drawMap && streetMapEnabled
    destinationPin = if drawMap, frame.mapPosition != nil, let directionPoint {
      WatchMapPosition(latitude: directionPoint.latitude, longitude: directionPoint.longitude)
    } else {
      nil
    }
    destinationPinFailed = routeStatus?.phase == .failed
    self.telemetryTrailEnabled = telemetryTrailEnabled
    self.telemetryGroupEnabled = telemetryGroupEnabled
    self.telemetryRouteEnabled = telemetryRouteEnabled
    mapGaugesAlpha = Double(mapGaugesPercent) / 100
    target = WatchMapTarget(
      spanM: WatchMapProjection.clampedSpanM(!hasNavigation ? group?.spanM ?? frame.routeSpanM : frame.routeSpanM),
      courseDeg: !hasNavigation ? group?.courseDeg ?? frame.courseDeg : frame.courseDeg,
      position: frame.mapPosition
    )
  }

  func trailAlpha(navFocus: Double) -> Double { layerAlpha(onTelemetry: telemetryTrailEnabled, navFocus: navFocus) }

  func groupAlpha(navFocus: Double) -> Double { layerAlpha(onTelemetry: telemetryGroupEnabled, navFocus: navFocus) }

  func routeAlpha(navFocus: Double) -> Double { layerAlpha(onTelemetry: telemetryRouteEnabled, navFocus: navFocus) }

  func riderAlpha(navFocus: Double) -> Double {
    layerAlpha(onTelemetry: telemetryTrailEnabled || telemetryGroupEnabled || telemetryRouteEnabled || (drawStreetMap && mapGaugesAlpha > 0), navFocus: navFocus)
  }

  private func layerAlpha(onTelemetry: Bool, navFocus: Double) -> Double {
    guard drawMap else { return 0 }
    return onTelemetry ? 1 : min(1, max(0, navFocus))
  }

  func mapAlpha(navFocus: Double) -> Double {
    guard drawStreetMap else { return 0 }
    return mapGaugesAlpha + (1 - mapGaugesAlpha) * min(1, max(0, navFocus))
  }
}

struct WatchMapTarget: Equatable {
  let spanM: Double
  let courseDeg: Double?
  let position: WatchMapPosition?
}

struct WatchMapNavigation: Equatable {
  let bearingDeg: Double
  let distanceM: Double
}
