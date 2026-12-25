import Foundation

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt
/// @parity /src/modules/settings/lib/appSounds.ts `EFFECTS_PACKS`
internal let effectsPackIds = ["arc", "pulse", "hev"]

internal let effectsPackFallback = "arc"

internal let renamedEffectsPackIds = ["clean": "pulse"]

internal func effectsPackId(_ pack: String) -> String {
  effectsPackIds.contains(pack) ? pack : effectsPackFallback
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt `OPTIONAL_SLOT_FALLBACK`
internal let optionalSlotFallback = [
  "cue.on": "severity.positive",
  "cue.off": "severity.warning",
  "cue.ride.end": "severity.info",
  "cue.rideTogether.created": "severity.positive",
  "cue.rideTogether.joined": "severity.positive",
]

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt `lookupSlot`
internal func lookupSlot(_ slot: String, hasOverride: (String) -> Bool, packHas: (String) -> Bool) -> String {
  if hasOverride(slot) || packHas(slot) { return slot }
  return optionalSlotFallback[slot].map { lookupSlot($0, hasOverride: hasOverride, packHas: packHas) } ?? slot
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt `RIDE_TOGETHER_CUES`
internal let rideTogetherCues = [
  "rideTogether.created",
  "rideTogether.joined",
  "rideTogether.riderJoined",
  "rideTogether.riderLeft",
  "rideTogether.lost",
  "rideTogether.restored",
  "rideTogether.signal.down",
  "rideTogether.signal.minor",
  "rideTogether.signal.serious",
  "rideTogether.signal.battery",
  "rideTogether.signal.tire",
  "rideTogether.signal.overheat",
  "rideTogether.signal.board",
  "rideTogether.signal.wait",
  "rideTogether.signal.break",
  "rideTogether.signal.ok",
  "rideTogether.signal.sent",
  "rideTogether.signal.cleared",
  "rideTogether.hazard.water",
  "rideTogether.hazard.terrain",
  "rideTogether.hazard.obstacle",
  "rideTogether.hazard.police",
  "rideTogether.hazard.sent",
]

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt `appCueSlot`
internal func appCueSlot(_ cue: String) -> String? {
  switch cue {
  case "on": return "cue.on"
  case "off": return "cue.off"
  case "ready": return "severity.positive"
  case "error": return "severity.critical"
  case "ride.end": return "cue.ride.end"
  case "rideTogether.created", "rideTogether.joined": return "cue.\(cue)"
  case "rideTogether.riderJoined", "rideTogether.signal.sent", "rideTogether.hazard.sent", "rideTogether.signal.down",
    "rideTogether.signal.wait", "rideTogether.signal.break":
    return "severity.info"
  case "rideTogether.riderLeft", "rideTogether.lost": return "severity.warning"
  case "rideTogether.restored", "rideTogether.signal.ok", "rideTogether.signal.cleared": return "severity.positive"
  case "rideTogether.signal.serious": return "severity.critical"
  case "rideTogether.signal.minor", "rideTogether.signal.battery", "rideTogether.signal.tire", "rideTogether.signal.overheat", "rideTogether.signal.board":
    return "severity.warning"
  case "rideTogether.hazard.water", "rideTogether.hazard.terrain", "rideTogether.hazard.obstacle", "rideTogether.hazard.police":
    return "severity.warning"
  default: return nil
  }
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt `appCueVoiceKey`
internal func appCueVoiceKey(_ cue: String) -> String? {
  switch cue {
  case "on": return "boardConnection.connected"
  case "off": return "boardConnection.lost"
  case "ready": return "boardConnection.ready"
  case "error": return "system.error"
  case "ride.end": return "ride.end"
  default: return rideTogetherCues.contains(cue) ? cue : nil
  }
}

internal func effectsPackSlotFiles(root: URL) -> [String: URL] {
  var files: [String: URL] = [:]
  for pack in effectsPackIds {
    for (key, url) in effectsPackSlotFiles(root: root, pack: pack) { files[key] = url }
  }
  return files
}

/// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/alerts/EffectsPacks.kt `packSlots`
internal func effectsPackSlotFiles(root: URL, pack: String) -> [String: URL] {
  let id = effectsPackId(pack)
  let dir = root.appendingPathComponent("effects-\(id)")
  // intentional-suppression: a missing or corrupt bundled manifest is reported by the player
  guard
    let data = try? Data(contentsOf: dir.appendingPathComponent("pack.json")),
    let manifest = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
    let slots = manifest["slots"] as? [String: String]
  else { return [:] }
  var files: [String: URL] = [:]
  for (slot, file) in slots { files["\(id)/\(slot)"] = dir.appendingPathComponent(file) }
  return files
}

internal func effectsPackVoices(root: URL) -> [String: String] {
  var voices: [String: String] = [:]
  for pack in effectsPackIds {
    // intentional-suppression: a pack without a readable manifest matches the fallback voice
    guard
      let data = try? Data(contentsOf: root.appendingPathComponent("effects-\(pack)/pack.json")),
      let manifest = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let voice = manifest["voice"] as? String
    else { continue }
    voices[pack] = voice
  }
  return voices
}
