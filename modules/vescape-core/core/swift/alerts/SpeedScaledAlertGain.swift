import Foundation

/// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/alerts/SpeedScaledAlertGain.kt `speedScaledAlertGain`
public func speedScaledAlertGain(
  enabled: Bool,
  minPercent: Int,
  minSpeedKmh: Int,
  maxSpeedKmh: Int,
  speedKmh: Double?
) -> Float {
  guard enabled else { return 1 }
  let minGain = Float(min(90, max(10, minPercent))) / 100
  guard let speedKmh, speedKmh.isFinite else { return minGain }
  let speed = abs(speedKmh)
  if speed <= Double(minSpeedKmh) { return minGain }
  if maxSpeedKmh <= minSpeedKmh || speed >= Double(maxSpeedKmh) { return 1 }
  let fraction = Float((speed - Double(minSpeedKmh)) / Double(maxSpeedKmh - minSpeedKmh))
  return minGain + (1 - minGain) * min(1, max(0, fraction))
}
