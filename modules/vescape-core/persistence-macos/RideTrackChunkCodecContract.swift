import Foundation

/// @parity /modules/vescape-core/persistence-jvm/src/test/kotlin/expo/modules/vescapecore/telemetry/RideTrackChunkCodecHostTest.kt `RideTrackChunkCodecHostTest`
func runRideTrackChunkCodecContract() throws {
  let fixture = try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: "shared/ride-track-chunk-codec-contract.json"))) as! [String: Any]
  var chains = [String: [RideTrackFix]]()
  var produced = [[String: Any]]()
  for chain in fixture["chains"] as! [[String: Any]] {
    let name = chain["name"] as! String
    let fixes = (chain["fixes"] as! [[String: Any]]).map { fix -> RideTrackFix in
      func long(_ key: String) -> Int64? { (fix[key] as? NSNumber)?.int64Value }
      return RideTrackFix(
        fixAtMs: long("fixAtMs")!, latitudeE7: long("latitudeE7")!, longitudeE7: long("longitudeE7")!, accuracyCm: long("accuracyCm"),
        gpsSpeedCentiMps: long("gpsSpeedCentiMps"), bearingCentiDeg: long("bearingCentiDeg"), altitudeCm: long("altitudeCm")
      )
    }
    chains[name] = fixes
    let blob = try RideTrackChunkCodec.encode(fixes)
    try require(try RideTrackChunkCodec.decode(blob) == fixes, "track chunk round trip \(name)")
    produced.append(["chain": name, "producer": "ios", "base64": blob.base64EncodedString()])
  }
  if let path = ProcessInfo.processInfo.environment["VESCAPE_TRACK_CHUNK_GOLDEN_OUT"] {
    try JSONSerialization.data(withJSONObject: produced, options: [.prettyPrinted, .sortedKeys]).write(to: URL(fileURLWithPath: path))
  }
  let golden = fixture["goldenBlobs"] as! [[String: Any]]
  let expected = Set(["android", "ios"].flatMap { producer in chains.keys.map { "\(producer) \($0)" } })
  try require(Set(golden.map { "\($0["producer"]!) \($0["chain"]!)" }) == expected, "every chain has a golden blob from both platforms")
  for blob in golden {
    let decoded = try RideTrackChunkCodec.decode(Data(base64Encoded: blob["base64"] as! String)!)
    try require(decoded == chains[blob["chain"] as! String]!, "golden track \(blob["producer"]!) \(blob["chain"]!) decodes")
  }
  for blob in fixture["rejectedBlobs"] as! [[String: Any]] {
    try requireChunkFormatError("rejects \(blob["name"]!)") {
      _ = try RideTrackChunkCodec.decode(Data(base64Encoded: blob["base64"] as! String)!)
    }
  }
  try requireChunkFormatError("encoder rejects a fix outside the declared width") {
    _ = try RideTrackChunkCodec.encode([RideTrackFix(
      fixAtMs: 0, latitudeE7: 0, longitudeE7: 0, accuracyCm: Int64(Int32.max) + 1, gpsSpeedCentiMps: nil, bearingCentiDeg: nil, altitudeCm: nil
    )])
  }
}

private func requireChunkFormatError(_ message: String, _ body: () throws -> Void) throws {
  do { try body() } catch is ChunkFormatError { return }
  throw Failure(description: message)
}
