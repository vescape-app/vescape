import VescapeCore

extension TelemetryLocationCapture {
  /// @parity /modules/vescape-core/core/kotlin/src/main/kotlin/app/vescape/core/location/LocationSnapshot.kt `toMap`
  /// @parity /modules/vescape-core/src/index.ts `LocationEvent`
  var map: [String: Any?] {
    [
      "latitude": latitude,
      "longitude": longitude,
      "speedMps": speedMps,
      "bearingDeg": bearingDeg,
      "accuracyM": accuracyM,
      "altitudeM": altitudeM,
      "timestamp": timestamp,
      "precise": precise,
      "courseDeg": courseDeg,
      "courseSourceTimestamp": courseSourceTimestamp,
    ]
  }
}

extension ScaledTelemetry {
  /// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/telemetry/TelemetryRepository.kt `toBucketPoint`
  func toBucketPoint() -> BucketTelemetryPoint {
    BucketTelemetryPoint(
      capturedAtMs: capturedAtMs,
      boardId: boardId,
      speedCentiKmh: speedCentiKmh,
      batteryVoltageMv: batteryVoltageMv,
      motorCurrentMa: motorCurrentMa,
      batteryCurrentMa: batteryCurrentMa,
      dutyPermille: dutyPermille,
      odometerCm: odometerCm,
      tempMosfetDeciC: tempMosfetDeciC,
      tempMotorDeciC: tempMotorDeciC
    )
  }
}
