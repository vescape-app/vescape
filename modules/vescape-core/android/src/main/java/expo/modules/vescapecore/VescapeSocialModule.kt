package expo.modules.vescapecore

import android.net.Uri
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.vescapecore.mappoints.MapPointApi
import expo.modules.vescapecore.maps.MapSearchApi
import expo.modules.vescapecore.maptiles.MapTiles
import expo.modules.vescapecore.notices.RideNotice
import expo.modules.vescapecore.notices.RideNoticeContent
import expo.modules.vescapecore.notices.RideNoticeLocation
import expo.modules.vescapecore.notices.RideNoticeSeverity
import expo.modules.vescapecore.notices.RideNotices
import expo.modules.vescapecore.riderprofiles.RiderProfileApi
import expo.modules.vescapecore.runtime.FrontendVisibility
import expo.modules.vescapecore.runtime.SessionEventRouter
import expo.modules.vescapecore.service.BoardSessionHost

/**
 * @parity /modules/vescape-core/ios/VescapeSocialModule.swift
 */
class VescapeSocialModule : VescapeModuleBase() {
  private var rideNoticesUnsub: (() -> Unit)? = null
  private var foregroundUnsub: (() -> Unit)? = null

  override fun definition() = ModuleDefinition {
    Name("VescapeSocial")

    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `Events`
    // @parity /modules/vescape-core/src/index.ts `VescapeSocialEvents`
    observeEvents(*SOCIAL_EVENTS) { event ->
      when (event) {
        "onRideTogetherConnection",
        "onRideTogetherSignalAvailability",
        "onPublicRideStatus",
        "onPublicRiders",
        "onPublicPins",
        "onRecentRiders",
        -> BoardSessionHost.replayRideTogetherEvent(event)
        "onRideNotices" -> emitRideNotices(RideNotices.current)
      }
    }

    OnCreate {
      SessionEventRouter.shared.register(ROUTER_KEY, this@VescapeSocialModule, RIDE_TOGETHER_EVENTS, ::emitIfObserved)
      rideNoticesUnsub?.invoke()
      rideNoticesUnsub = RideNotices.addListener(::emitRideNotices)
      foregroundUnsub = FrontendVisibility.addForegroundListener {
        emitRideNotices(RideNotices.current)
      }
    }

    OnDestroy {
      SessionEventRouter.shared.unregister(ROUTER_KEY, this@VescapeSocialModule)
      rideNoticesUnsub?.invoke()
      rideNoticesUnsub = null
      foregroundUnsub?.invoke()
      foregroundUnsub = null
      teardownBase()
    }

    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `startRideTogetherObserve`
    Function("startRideTogetherObserve") { serverUrl: String ->
      BoardSessionHost.startRideTogetherObserve(appCtx, serverUrl)
    }
    Function("stopRideTogetherObserve") {
      BoardSessionHost.stopRideTogetherObserve()
    }
    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `sendRideTogetherSignal`
    Function("sendRideTogetherSignal") { kind: String ->
      BoardSessionHost.sendRideTogetherSignal(kind)
    }
    Function("clearRideTogetherSignal") {
      BoardSessionHost.clearRideTogetherSignal()
    }
    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `sendRideTogetherHazard`
    Function("sendRideTogetherHazard") { kind: String ->
      BoardSessionHost.sendRideTogetherHazard(kind)
    }
    Function("clearRideTogetherHazard") {
      BoardSessionHost.clearRideTogetherHazard()
    }
    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `setPublicRide`
    Function("setPublicRide") { on: Boolean, until: Double? ->
      BoardSessionHost.setPublicRide(on, until?.toLong())
    }
    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `setPublicRideVisibility`
    // @parity /modules/vescape-core/src/index.ts `setPublicRideVisibility`
    Function("setPublicRideVisibility") { visibility: String ->
      BoardSessionHost.setPublicRideVisibility(visibility)
    }
    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `setManualPublicRideSharing`
    // @parity /modules/vescape-core/src/index.ts `setManualPublicRideSharing`
    Function("setManualPublicRideSharing") { enabled: Boolean ->
      BoardSessionHost.setManualPublicRideSharing(enabled)
    }
    Function("watchPublicRiders") { BoardSessionHost.watchPublicRiders() }
    Function("stopWatchingPublicRiders") { BoardSessionHost.stopWatchingPublicRiders() }

    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `dismissRideNotice`
    Function("getRideNotices") { RideNotices.current.map { it.toMap() } }
    Function("dismissRideNotice") { id: Int, rev: Int -> RideNotices.dismiss(id, rev) }
    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `devPostRideNotice`
    // @parity /modules/vescape-core/src/index.ts `DevRideNoticeParams`
    Function("devPostRideNotice") { notice: Map<String, Any?> ->
      val severity = RideNoticeSeverity.fromWire(notice["severity"] as? String)
        ?: throw IllegalArgumentException("Unknown Ride Notice severity")
      val lat = (notice["lat"] as? Number)?.toDouble()
      val lng = (notice["lng"] as? Number)?.toDouble()
      RideNotices.post(
        key = notice["key"] as String,
        content = RideNoticeContent(
          severity = severity,
          title = notice["title"] as String,
          details = notice["details"] as String,
          postedAt = (notice["postedAt"] as Number).toLong(),
          location = if (lat != null && lng != null) RideNoticeLocation(lat, lng) else null,
          expiresAt = (notice["expiresAt"] as? Number)?.toLong(),
        ),
        revision = notice["revision"] as String,
      )
    }
    Function("devClearRideNotice") { key: String -> RideNotices.clear(key) }

    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `mapTile`
    AsyncFunction("mapTile") Coroutine { z: Int, x: Int, y: Int ->
      MapTiles.get(appCtx).tile(z, x, y)?.let { Uri.fromFile(it).toString() }
    }

    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `searchMap`
    AsyncFunction("searchMap") Coroutine { query: String, limit: Int, proximity: String? ->
      MapSearchApi.get(appCtx).search(query, limit, proximity)
    }
    AsyncFunction("reverseGeocodeMap") Coroutine { latitude: Double, longitude: Double ->
      MapSearchApi.get(appCtx).reverse(latitude, longitude)
    }

    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `getNearbyMapPoints`
    AsyncFunction("getNearbyMapPoints") Coroutine { latitude: Double, longitude: Double, radiusMeters: Int ->
      MapPointApi.get(appCtx).nearby(latitude, longitude, radiusMeters)
    }
    AsyncFunction("createMapPoint") Coroutine { values: Map<String, Any?> ->
      MapPointApi.get(appCtx).create(values)
    }
    AsyncFunction("updateMapPoint") Coroutine { id: String, patch: Map<String, Any?> ->
      MapPointApi.get(appCtx).update(id, patch)
    }
    AsyncFunction("deleteMapPoint") Coroutine { id: String ->
      MapPointApi.get(appCtx).delete(id)
    }
    AsyncFunction("setMapPointReaction") Coroutine { id: String, reaction: String? ->
      MapPointApi.get(appCtx).setReaction(id, reaction)
    }

    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `getRiderProfile`
    AsyncFunction("getRiderProfile") Coroutine { ->
      RiderProfileApi.get(appCtx).mine()
    }
    AsyncFunction("saveRiderProfile") Coroutine { nick: String, nationality: String? ->
      RiderProfileApi.get(appCtx).save(nick, nationality)
    }
    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `getFriends`
    AsyncFunction("searchRiders") Coroutine { nick: String ->
      RiderProfileApi.get(appCtx).search(nick)
    }
    AsyncFunction("getRider") Coroutine { accountId: String ->
      RiderProfileApi.get(appCtx).rider(accountId)
    }
    AsyncFunction("getFriends") Coroutine { ->
      RiderProfileApi.get(appCtx).friends()
    }
    AsyncFunction("sendFriendRequest") Coroutine { accountId: String ->
      RiderProfileApi.get(appCtx).requestFriend(accountId)
    }
    AsyncFunction("acceptFriendRequest") Coroutine { accountId: String ->
      RiderProfileApi.get(appCtx).acceptFriend(accountId)
    }
    AsyncFunction("deleteFriendRequest") Coroutine { accountId: String ->
      RiderProfileApi.get(appCtx).deleteFriendRequest(accountId)
    }
    AsyncFunction("removeFriend") Coroutine { accountId: String ->
      RiderProfileApi.get(appCtx).removeFriend(accountId)
    }
    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `getRodeWith`
    AsyncFunction("getRodeWith") Coroutine { from: String, to: String ->
      RiderProfileApi.get(appCtx).rodeWith(from, to)
    }
    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `getFriendRides`
    // @parity /modules/vescape-core/src/index.ts `getFriendRides`
    AsyncFunction("getFriendRides") Coroutine { accountId: String, limit: Int?, before: String? ->
      RiderProfileApi.get(appCtx).friendRides(accountId, limit, before)
    }
    // @parity /modules/vescape-core/ios/VescapeSocialModule.swift `getFriendRideTrack`
    AsyncFunction("getFriendRideTrack") Coroutine { accountId: String, from: String, to: String ->
      RiderProfileApi.get(appCtx).friendRideTrack(accountId, from, to)
    }
  }

  /**
   * @parity /modules/vescape-core/ios/VescapeSocialModule.swift `emitRideNotices`
   * @parity /modules/vescape-core/src/index.ts `RideNoticesEvent`
   */
  private fun emitRideNotices(notices: List<RideNotice>) {
    emitIfObserved("onRideNotices", mapOf("notices" to notices.map { it.toMap() }))
  }

  private companion object {
    const val ROUTER_KEY = "social"
    val RIDE_TOGETHER_EVENTS = setOf(
      "onRideTogetherConnection",
      "onRideTogetherError",
      "onRideTogetherSignalAvailability",
      "onPublicRideStatus",
      "onPublicRiders",
      "onPublicPins",
      "onRecentRiders",
    )
    val SOCIAL_EVENTS = arrayOf(
      "onRideTogetherConnection",
      "onRideTogetherError",
      "onRideTogetherSignalAvailability",
      "onPublicRideStatus",
      "onPublicRiders",
      "onPublicPins",
      "onRecentRiders",
      "onRideNotices",
    )
  }
}
