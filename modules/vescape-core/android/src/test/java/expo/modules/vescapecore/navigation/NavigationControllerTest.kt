package expo.modules.vescapecore.navigation

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * @parity /modules/vescape-core/ios/navigation/NavigationControllerTests.swift
 */
class NavigationControllerTest {

    @Test
    fun `riding backwards along the path does not reroute`() {
        val routes = FixedRoutes(DirectionsResult.Failed)
        val old = Navigation(RIDER_LAT + 0.01, RIDER_LNG, NavigationProfile.WALKING,
            1L, NavigationStatus.READY, 1112.0, 600.0,
            listOf(RIDER_LAT to RIDER_LNG, RIDER_LAT + 0.01 to RIDER_LNG))
        val controller = NavigationController(routes, FakeStore(old, old.targetLatitude to old.targetLongitude), nowMillis = { 0L })
        controller.restore()
        Thread.sleep(SETTLE_MS)
        for (offset in listOf(0.008, 0.005, 0.002, 0.0)) {
            controller.onFix(RIDER_LAT + offset, RIDER_LNG, 5.0)
        }
        Thread.sleep(SETTLE_MS)
        assertEquals(0, routes.calls.get())
    }

    @Test
    fun `automatic threshold pending success and clear ordering`() {
        val routes = GatedRoutes()
        val old = Navigation(RIDER_LAT + 0.1, RIDER_LNG + 0.1, NavigationProfile.WALKING,
            1L, NavigationStatus.READY, 1000.0, 600.0,
            listOf(RIDER_LAT to RIDER_LNG, RIDER_LAT + 0.1 to RIDER_LNG + 0.1))
        var threshold = 1000.0
        val controller = NavigationController(routes, FakeStore(old, old.targetLatitude to old.targetLongitude),
            loadRerouteDistanceMeters = { threshold }, nowMillis = { 0L })
        controller.restore()
        Thread.sleep(SETTLE_MS)
        val revision = controller.current!!.revision
        val offLatitude = RIDER_LAT + 0.001
        controller.onFix(offLatitude, RIDER_LNG, 0.0)
        val distance = controller.currentProgress!!.deviationMeters
        threshold = distance
        controller.reloadRerouteDistance()
        Thread.sleep(SETTLE_MS)
        controller.onFix(offLatitude, RIDER_LNG, 0.0)
        assertTrue(!controller.computing)
        threshold = distance - 0.1
        controller.reloadRerouteDistance()
        Thread.sleep(SETTLE_MS)
        controller.onFix(offLatitude, RIDER_LNG, 0.0)
        assertTrue(routes.started.await(WAIT_SECONDS, TimeUnit.SECONDS))
        repeat(10) { controller.onFix(offLatitude, RIDER_LNG, 0.0) }
        assertEquals(1, routes.calls.get())
        assertSamePath(old, controller.current)
        routes.gate(old.targetLatitude).countDown()
        Thread.sleep(SETTLE_MS)
        assertTrue(!controller.computing)
        assertTrue(controller.current!!.automatic)
        assertTrue(controller.current!!.revision > revision)
        assertEquals(offLatitude, controller.current!!.points.first().first, 0.0)
        assertEquals(0.0, controller.currentProgress!!.deviationMeters, 0.01)
        controller.clear()
        controller.onFix(offLatitude, RIDER_LNG, 0.0)
        assertNull(controller.current)
        assertEquals(1, routes.calls.get())
    }

    @Test
    fun `failed automatic replacement keeps path and waits before retry`() {
        var now = 0L
        val routes = FixedRoutes(DirectionsResult.Failed)
        val old = Navigation(TARGET_LAT, TARGET_LNG, NavigationProfile.WALKING,
            1L, NavigationStatus.READY, 1000.0, 600.0,
            listOf(RIDER_LAT to RIDER_LNG, TARGET_LAT to TARGET_LNG))
        val controller = NavigationController(routes, FakeStore(old, TARGET_LAT to TARGET_LNG), nowMillis = { now })
        controller.restore()
        Thread.sleep(SETTLE_MS)
        controller.onFix(RIDER_LAT + 0.01, RIDER_LNG, 0.0)
        Thread.sleep(SETTLE_MS)
        assertSamePath(old, controller.current)
        assertEquals(1, routes.calls.get())
        repeat(10) { controller.onFix(RIDER_LAT + 0.01, RIDER_LNG, 0.0) }
        Thread.sleep(SETTLE_MS)
        assertEquals(1, routes.calls.get())
        now = 30_000L
        controller.onFix(RIDER_LAT + 0.01, RIDER_LNG, 0.0)
        Thread.sleep(SETTLE_MS)
        assertEquals(2, routes.calls.get())
        now = 60_000L
        controller.onFix(RIDER_LAT + 0.01, RIDER_LNG, 0.0)
        Thread.sleep(SETTLE_MS)
        assertEquals(2, routes.calls.get())
        now = 90_000L
        controller.onFix(RIDER_LAT + 0.01, RIDER_LNG, 0.0)
        Thread.sleep(SETTLE_MS)
        assertEquals(3, routes.calls.get())
    }

    @Test
    fun `profile change invalidates pending automatic result`() {
        val routes = GatedRoutes()
        val old = Navigation(TARGET_LAT, TARGET_LNG, NavigationProfile.WALKING,
            1L, NavigationStatus.READY, 1000.0, 600.0,
            listOf(RIDER_LAT to RIDER_LNG, TARGET_LAT to TARGET_LNG))
        val controller = NavigationController(routes, FakeStore(old, TARGET_LAT to TARGET_LNG), nowMillis = { 0L })
        controller.restore()
        Thread.sleep(SETTLE_MS)
        controller.onFix(RIDER_LAT + 0.01, RIDER_LNG, 0.0)
        assertTrue(routes.started.await(WAIT_SECONDS, TimeUnit.SECONDS))
        controller.selectProfile(NavigationProfile.CYCLING)
        routes.gate(TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)
        assertSamePath(old, controller.current)
        assertEquals(NavigationProfile.CYCLING, controller.currentProfile)
    }

    @Test
    fun `explicit replacement reprojects onto the new revision`() {
        val old = Navigation(TARGET_LAT, TARGET_LNG, NavigationProfile.WALKING,
            1L, NavigationStatus.READY, 1000.0, 600.0,
            listOf(RIDER_LAT to RIDER_LNG, TARGET_LAT to TARGET_LNG))
        val routes = FixedRoutes(DirectionsResult.Path(old.points, old.distanceMeters, old.durationSeconds))
        val controller = NavigationController(routes, FakeStore(old, TARGET_LAT to TARGET_LNG))
        controller.restore()
        Thread.sleep(SETTLE_MS)
        val revision = controller.current!!.revision
        val projections = AtomicInteger(0)
        controller.onProgressChange = { if (it != null) projections.incrementAndGet() }
        controller.onFix(RIDER_LAT, RIDER_LNG, 0.0)
        controller.recompute(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)
        assertTrue(controller.current!!.revision > revision)
        assertTrue(!controller.current!!.automatic)
        assertEquals(controller.current!!.revision, controller.currentProgress!!.navigationRevision)
        assertEquals(2, projections.get())
    }

    private fun assertSamePath(expected: Navigation?, actual: Navigation?) =
        assertEquals(expected?.copy(revision = 0, automatic = false), actual?.copy(revision = 0, automatic = false))

    private class GatedRoutes(private val result: DirectionsResult? = null) : DirectionsRoutes {
        private val gates = mutableMapOf<Double, CountDownLatch>()
        val started = CountDownLatch(1)
        val calls = AtomicInteger(0)

        fun gate(targetLatitude: Double): CountDownLatch =
            synchronized(gates) { gates.getOrPut(targetLatitude) { CountDownLatch(1) } }

        override suspend fun route(
            fromLatitude: Double,
            fromLongitude: Double,
            toLatitude: Double,
            toLongitude: Double,
            profile: String,
        ): DirectionsResult {
            calls.incrementAndGet()
            started.countDown()
            gate(toLatitude).await(WAIT_SECONDS, TimeUnit.SECONDS)
            return result ?: DirectionsResult.Path(
                listOf(fromLatitude to fromLongitude, toLatitude to toLongitude),
                distanceMeters = 1_000.0,
                durationSeconds = 600.0,
            )
        }
    }

    private class FixedRoutes(private val result: DirectionsResult) : DirectionsRoutes {
        val calls = AtomicInteger(0)
        override suspend fun route(
            fromLatitude: Double,
            fromLongitude: Double,
            toLatitude: Double,
            toLongitude: Double,
            profile: String,
        ): DirectionsResult { calls.incrementAndGet(); return result }
    }

    private class FakeStore(
        var stored: Navigation? = null,
        var directionPoint: Pair<Double, Double>? = null,
        var storedProfile: NavigationProfile? = null,
        private val profileGate: CountDownLatch? = null,
    ) : NavigationStore {
        private val lock = Any()

        override suspend fun load(): Navigation? = synchronized(lock) { stored }

        override suspend fun save(navigation: Navigation?) {
            synchronized(lock) { stored = navigation }
        }

        override suspend fun directionPoint(): Pair<Double, Double>? = synchronized(lock) { directionPoint }

        override suspend fun loadProfile(): NavigationProfile? {
            profileGate?.await(WAIT_SECONDS, TimeUnit.SECONDS)
            return synchronized(lock) { storedProfile }
        }

        override suspend fun saveProfile(profile: NavigationProfile) {
            synchronized(lock) { storedProfile = profile }
        }
    }

    private class ProfileRecordingRoutes : DirectionsRoutes {
        private val seen = mutableListOf<String>()

        val profiles: List<String> get() = synchronized(seen) { seen.toList() }

        override suspend fun route(
            fromLatitude: Double,
            fromLongitude: Double,
            toLatitude: Double,
            toLongitude: Double,
            profile: String,
        ): DirectionsResult {
            synchronized(seen) { seen += profile }
            return DirectionsResult.Path(
                listOf(fromLatitude to fromLongitude, toLatitude to toLongitude),
                distanceMeters = 1_000.0,
                durationSeconds = 600.0,
            )
        }
    }

    private fun controller(
        routes: DirectionsRoutes,
        store: NavigationStore = FakeStore(),
    ): Pair<NavigationController, MutableList<Navigation?>> {
        val controller =
            NavigationController(routes, store, CoroutineScope(SupervisorJob() + Dispatchers.IO))
        val emitted = mutableListOf<Navigation?>()
        controller.onChange = { synchronized(emitted) { emitted += it } }
        return controller to emitted
    }

    private fun navigation(targetLatitude: Double = TARGET_LAT) = Navigation(
        targetLatitude = targetLatitude,
        targetLongitude = TARGET_LNG,
        profile = NavigationProfile.WALKING,
        computedAtMs = 1_700_000_000_000L,
        status = NavigationStatus.READY,
        distanceMeters = 1_000.0,
        durationSeconds = 600.0,
        points = listOf(RIDER_LAT to RIDER_LNG, targetLatitude to TARGET_LNG),
    )

    @Test
    fun `a stored path comes back on restore without a Directions call`() {
        val routes = GatedRoutes()
        val store = FakeStore(navigation(), TARGET_LAT to TARGET_LNG)
        val (controller, emitted) = controller(routes, store)

        controller.restore()
        Thread.sleep(SETTLE_MS)

        assertEquals(TARGET_LAT, controller.current?.targetLatitude)
        assertEquals(navigation().points, controller.current?.points)
        assertEquals(0, routes.calls.get())
        synchronized(emitted) { assertEquals(1, emitted.size) }
    }

    @Test
    fun `a stored path whose target disagrees with the Direction Point is discarded`() {
        val store = FakeStore(navigation(), SECOND_TARGET_LAT to TARGET_LNG)
        val (controller, emitted) = controller(GatedRoutes(), store)

        controller.restore()
        Thread.sleep(SETTLE_MS)

        assertNull(controller.current)
        assertNull(store.stored)
        synchronized(emitted) { assertTrue(emitted.isEmpty()) }
    }

    @Test
    fun `a rider tap during restore wins over the stored path`() {
        val routes = GatedRoutes()
        val store = FakeStore(navigation(), TARGET_LAT to TARGET_LNG)
        val (controller, _) = controller(routes, store)

        controller.restore()
        controller.setTarget(SECOND_TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        routes.gate(SECOND_TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)

        assertEquals(SECOND_TARGET_LAT, controller.current?.targetLatitude)
        assertEquals(SECOND_TARGET_LAT, store.stored?.targetLatitude)
    }

    @Test
    fun `clearing the Direction Point erases the stored path`() {
        val routes = GatedRoutes()
        val store = FakeStore()
        val (controller, _) = controller(routes, store)

        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        routes.gate(TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)
        assertEquals(TARGET_LAT, store.stored?.targetLatitude)

        controller.clear()
        Thread.sleep(SETTLE_MS)

        assertNull(store.stored)
    }

    @Test
    fun `a fetch that resolves after a clear does not resurrect the path`() {
        val routes = GatedRoutes()
        val (controller, emitted) = controller(routes)

        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        assertTrue(routes.started.await(WAIT_SECONDS, TimeUnit.SECONDS))
        controller.clear()
        routes.gate(TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)

        assertNull(controller.current)
        synchronized(emitted) { assertTrue(emitted.all { it == null }) }
    }

    @Test
    fun `a slow earlier fetch does not overwrite a newer target`() {
        val routes = GatedRoutes()
        val (controller, _) = controller(routes)

        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        assertTrue(routes.started.await(WAIT_SECONDS, TimeUnit.SECONDS))
        controller.setTarget(SECOND_TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        routes.gate(SECOND_TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)
        routes.gate(TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)

        assertEquals(SECOND_TARGET_LAT, controller.current?.targetLatitude)
    }

    @Test
    fun `moving the Direction Point drops the old path before the new one arrives`() {
        val routes = GatedRoutes()
        val (controller, emitted) = controller(routes)

        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        routes.gate(TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)
        assertEquals(TARGET_LAT, controller.current?.targetLatitude)

        controller.setTarget(SECOND_TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)

        assertNull(controller.current)
        synchronized(emitted) { assertNull(emitted.last()) }
    }

    @Test
    fun `no rider position is reported as a fetch failure, not as no Navigation`() {
        val routes = GatedRoutes()
        val (controller, _) = controller(routes)

        controller.setTarget(TARGET_LAT, TARGET_LNG, null, null)

        assertEquals(NavigationStatus.FETCH_FAILED, controller.current?.status)
        assertTrue(controller.current?.points.isNullOrEmpty())
        assertEquals(0, routes.calls.get())
    }

    @Test
    fun `a failed fetch and an empty answer are different failures`() {
        val (failing, _) = controller(FixedRoutes(DirectionsResult.Failed))
        failing.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)

        val (empty, _) = controller(FixedRoutes(DirectionsResult.NoPath))
        empty.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)

        assertEquals(NavigationStatus.FETCH_FAILED, failing.current?.status)
        assertEquals(NavigationStatus.NO_PATH_FOUND, empty.current?.status)
    }

    @Test
    fun `a path that detours absurdly around the target is no path at all`() {
        val detour = DirectionsResult.Path(
            listOf(RIDER_LAT to RIDER_LNG, RIDER_LAT + 0.5 to RIDER_LNG, TARGET_LAT to TARGET_LNG),
            distanceMeters = 110_000.0,
            durationSeconds = 90_000.0,
        )
        val (controller, _) = controller(FixedRoutes(detour))

        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)

        assertEquals(NavigationStatus.NO_PATH_FOUND, controller.current?.status)
        assertTrue(controller.current?.points.isNullOrEmpty())
    }

    @Test
    fun `a failed Navigation is stored, so a restart does not hide the failure`() {
        val store = FakeStore(directionPoint = TARGET_LAT to TARGET_LNG)
        val (controller, _) = controller(FixedRoutes(DirectionsResult.Failed), store)

        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)
        assertEquals(NavigationStatus.FETCH_FAILED, store.stored?.status)

        val (restarted, _) = controller(GatedRoutes(), store)
        restarted.restore()
        Thread.sleep(SETTLE_MS)

        assertEquals(NavigationStatus.FETCH_FAILED, restarted.current?.status)
    }

    @Test
    fun `retrying a failed Navigation recomputes it from the rider's current position`() {
        val routes = GatedRoutes()
        val store = FakeStore(directionPoint = TARGET_LAT to TARGET_LNG)
        val (controller, _) = controller(FixedRoutes(DirectionsResult.Failed), store)
        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)

        val (retrying, _) = controller(routes, store)
        retrying.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT + 0.01, RIDER_LNG)
        routes.gate(TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)

        assertEquals(NavigationStatus.READY, retrying.current?.status)
        assertEquals(RIDER_LAT + 0.01, retrying.current?.points?.first()?.first ?: 0.0, 1e-9)
    }

    @Test
    fun `the sticky profile is what the next Navigation is computed under`() {
        val routes = ProfileRecordingRoutes()
        val store = FakeStore(storedProfile = NavigationProfile.CYCLING)
        val (controller, _) = controller(routes, store)

        controller.restore()
        Thread.sleep(SETTLE_MS)
        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)

        assertEquals(listOf("cycling"), routes.profiles)
        assertEquals(NavigationProfile.CYCLING, controller.current?.profile)
    }

    @Test
    fun `a rider who has never chosen walks`() {
        val routes = ProfileRecordingRoutes()
        val (controller, _) = controller(routes, FakeStore())

        controller.restore()
        Thread.sleep(SETTLE_MS)
        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)

        assertEquals(listOf("walking"), routes.profiles)
    }

    @Test
    fun `choosing a profile sticks it for the next Navigation`() {
        val routes = ProfileRecordingRoutes()
        val store = FakeStore()
        val (controller, _) = controller(routes, store)

        controller.selectProfile(NavigationProfile.DRIVING)
        controller.recompute(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)

        assertEquals(NavigationProfile.DRIVING, store.storedProfile)
        assertEquals(NavigationProfile.DRIVING, controller.current?.profile)
        controller.setTarget(SECOND_TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)
        assertEquals(listOf("driving", "driving"), routes.profiles)
    }

    @Test
    fun `a recompute that finds nothing leaves the drawn path alone`() {
        val store = FakeStore(navigation(), TARGET_LAT to TARGET_LNG)
        val (controller, emitted) = controller(FixedRoutes(DirectionsResult.Failed), store)
        controller.restore()
        Thread.sleep(SETTLE_MS)
        val drawn = controller.current
        assertEquals(NavigationStatus.READY, drawn?.status)

        controller.recompute(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)

        assertSamePath(drawn, controller.current)
        assertEquals(NavigationStatus.READY, store.stored?.status)
        synchronized(emitted) { assertEquals(NavigationStatus.READY, emitted.last()?.status) }
    }

    @Test
    fun `a recompute with nothing drawn yet reports the failure`() {
        val (controller, _) = controller(FixedRoutes(DirectionsResult.NoPath))

        controller.recompute(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)

        assertEquals(NavigationStatus.NO_PATH_FOUND, controller.current?.status)
    }

    @Test
    fun `a profile chosen during restore wins over the stored one`() {
        val routes = ProfileRecordingRoutes()
        val gate = CountDownLatch(1)
        val store = FakeStore(storedProfile = NavigationProfile.CYCLING, profileGate = gate)
        val (controller, _) = controller(routes, store)

        controller.restore()
        controller.selectProfile(NavigationProfile.DRIVING)
        gate.countDown()
        Thread.sleep(SETTLE_MS)

        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)

        assertEquals(listOf("driving"), routes.profiles)
        assertEquals(NavigationProfile.DRIVING, store.storedProfile)
    }

    @Test
    fun `a fix fills Route Progress, and clearing the Navigation takes it away`() {
        val store = FakeStore(navigation(), TARGET_LAT to TARGET_LNG)
        val (controller, _) = controller(GatedRoutes(), store)
        val progress = mutableListOf<RouteProgress?>()
        controller.onProgressChange = { synchronized(progress) { progress += it } }

        controller.restore()
        Thread.sleep(SETTLE_MS)
        controller.onFix(RIDER_LAT, RIDER_LNG, speedMps = 5.0)

        assertEquals(RIDER_LAT, controller.currentProgress?.latitude)

        controller.clear()

        assertNull(controller.currentProgress)
        synchronized(progress) { assertEquals(listOf(false, true), progress.map { it == null }) }
    }

    @Test
    fun `the path listener fires on restore and clear, and not on a failure over a drawn path`() {
        val store = FakeStore(navigation(), TARGET_LAT to TARGET_LNG)
        val (controller, _) = controller(FixedRoutes(DirectionsResult.Failed), store)
        val paths = mutableListOf<List<Pair<Double, Double>>?>()
        controller.onPathChange = { synchronized(paths) { paths += it } }

        controller.restore()
        Thread.sleep(SETTLE_MS)
        controller.recompute(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)
        controller.clear()

        synchronized(paths) {
            assertEquals(listOf(navigation().points, null), paths)
        }
    }

    @Test
    fun `a fix without a path publishes no Route Progress`() {
        val (controller, _) = controller(GatedRoutes())

        controller.onFix(RIDER_LAT, RIDER_LNG, speedMps = 5.0)

        assertNull(controller.currentProgress)
    }

    @Test
    fun `a selected route is available to the watch without another GPS fix`() {
        val route = navigation()
        val (controller, _) = controller(FixedRoutes(DirectionsResult.Path(
            route.points!!, distanceMeters = 1_000.0, durationSeconds = 600.0,
        )))
        controller.onFix(RIDER_LAT, RIDER_LNG, speedMps = 0.0)
        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        Thread.sleep(SETTLE_MS)
        assertEquals(NavigationStatus.READY, controller.current?.status)
        val beforeNextFix = controller.currentProgress
        controller.onFix(RIDER_LAT, RIDER_LNG, speedMps = 0.0)
        assertTrue("Control: the same GPS fix makes navigation available", controller.currentProgress != null)
        assertTrue("Route is ready but watch navigation stays blank until another GPS fix", beforeNextFix != null)
    }

    @Test
    fun `a newer fix received during routing is used immediately and clear ends loading`() {
        val routes = GatedRoutes()
        val (controller, _) = controller(routes)
        controller.onFix(RIDER_LAT, RIDER_LNG, 0.0)
        controller.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        assertTrue(controller.computing)
        controller.onFix(RIDER_LAT + 0.01, RIDER_LNG + 0.01, 0.0)
        routes.gate(TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)
        assertTrue(controller.currentProgress!!.latitude > RIDER_LAT)
        assertTrue(!controller.computing)
        controller.setTarget(SECOND_TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        assertTrue(controller.computing)
        controller.clear()
        assertTrue(!controller.computing)
        routes.gate(SECOND_TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)
        assertNull(controller.current)
        assertNull(controller.currentProgress)
    }

    @Test
    fun `near target hides route at 100 m, suppresses reroutes with hysteresis, and resumes on clear exit`() {
        var now = 0L
        val routes = FixedRoutes(DirectionsResult.Path(
            listOf(RIDER_LAT to RIDER_LNG, TARGET_LAT to TARGET_LNG),
            distanceMeters = 1_000.0,
            durationSeconds = 600.0,
        ))
        val old = Navigation(TARGET_LAT, TARGET_LNG, NavigationProfile.WALKING,
            1L, NavigationStatus.READY, 1_000.0, 600.0,
            listOf(RIDER_LAT to RIDER_LNG, RIDER_LAT to TARGET_LNG))
        val controller = NavigationController(
            routes,
            FakeStore(old, TARGET_LAT to TARGET_LNG),
            loadRerouteDistanceMeters = { 1.0 },
            nowMillis = { now },
        )
        val targets = mutableListOf<Pair<Pair<Double, Double>?, Boolean>>()
        controller.onTargetChange = { target, near -> synchronized(targets) { targets += target to near } }
        controller.restore()
        Thread.sleep(SETTLE_MS)

        controller.onFix(offsetNorthLat(TARGET_LAT, 105.0), TARGET_LNG, 0.0)
        assertFalse(controller.nearTarget)
        Thread.sleep(SETTLE_MS)
        assertEquals(1, routes.calls.get())

        now = 60_000L
        controller.onFix(offsetNorthLat(TARGET_LAT, 100.0), TARGET_LNG, 0.0)
        assertTrue(controller.nearTarget)
        now = 120_000L
        repeat(5) {
            now += 60_000L
            controller.onFix(offsetNorthLat(TARGET_LAT, 80.0), TARGET_LNG, 0.0)
        }
        Thread.sleep(SETTLE_MS)
        assertEquals(1, routes.calls.get())

        now += 60_000L
        controller.onFix(offsetNorthLat(TARGET_LAT, 115.0), TARGET_LNG, 0.0)
        assertTrue(controller.nearTarget)
        Thread.sleep(SETTLE_MS)
        assertEquals(1, routes.calls.get())

        now += 60_000L
        controller.onFix(offsetNorthLat(TARGET_LAT, 130.0), TARGET_LNG, 0.0)
        assertFalse(controller.nearTarget)
        Thread.sleep(SETTLE_MS)
        assertEquals(2, routes.calls.get())
    }

    @Test
    fun `entering 100 m cancels an in-flight automatic reroute and keeps manual responses quiet`() {
        val routes = GatedRoutes()
        val old = Navigation(TARGET_LAT, TARGET_LNG, NavigationProfile.WALKING,
            1L, NavigationStatus.READY, 1_000.0, 600.0,
            listOf(RIDER_LAT to RIDER_LNG, TARGET_LAT to TARGET_LNG))
        val controller = NavigationController(
            routes,
            FakeStore(old, TARGET_LAT to TARGET_LNG),
            loadRerouteDistanceMeters = { 1.0 },
            nowMillis = { 0L },
        )
        controller.restore()
        Thread.sleep(SETTLE_MS)
        val initialRevision = controller.current!!.revision

        controller.onFix(RIDER_LAT + 0.01, RIDER_LNG, 0.0)
        assertTrue(routes.started.await(WAIT_SECONDS, TimeUnit.SECONDS))
        assertTrue(controller.computing)

        controller.onFix(offsetNorthLat(TARGET_LAT, 50.0), TARGET_LNG, 0.0)
        assertTrue(controller.nearTarget)
        assertFalse(controller.computing)
        routes.gate(TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)
        assertEquals(initialRevision, controller.current!!.revision)
        assertTrue(controller.nearTarget)

        val manualRoutes = GatedRoutes()
        val (manual, _) = controller(manualRoutes)
        manual.onFix(offsetNorthLat(TARGET_LAT, 50.0), TARGET_LNG, 0.0)
        manual.setTarget(TARGET_LAT, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        assertTrue(manual.nearTarget)
        manualRoutes.gate(TARGET_LAT).countDown()
        Thread.sleep(SETTLE_MS)
        assertEquals(NavigationStatus.READY, manual.current?.status)
        assertTrue(manual.nearTarget)
    }

    @Test
    fun `replacing or clearing target resets proximity and restore publishes cold-start target`() {
        val store = FakeStore(stored = null, directionPoint = TARGET_LAT to TARGET_LNG)
        val (controller, _) = controller(GatedRoutes(), store)
        controller.onFix(offsetNorthLat(TARGET_LAT, 40.0), TARGET_LNG, 0.0)
        controller.restore()
        Thread.sleep(SETTLE_MS)

        assertEquals(TARGET_LAT to TARGET_LNG, controller.currentTarget)
        assertTrue(controller.nearTarget)

        val nextLat = offsetNorthLat(TARGET_LAT, 150.0)
        controller.setTarget(nextLat, TARGET_LNG, RIDER_LAT, RIDER_LNG)
        assertEquals(nextLat to TARGET_LNG, controller.currentTarget)
        assertFalse(controller.nearTarget)

        controller.onFix(offsetNorthLat(nextLat, 30.0), TARGET_LNG, 0.0)
        assertTrue(controller.nearTarget)
        controller.clear()
        assertNull(controller.currentTarget)
        assertFalse(controller.nearTarget)
    }

    private fun offsetNorthLat(latitude: Double, meters: Double): Double =
        latitude + meters / 111_195.0

    private companion object {
        const val RIDER_LAT = 52.2
        const val RIDER_LNG = 21.0
        const val TARGET_LAT = 52.3
        const val SECOND_TARGET_LAT = 52.4
        const val TARGET_LNG = 21.1
        const val WAIT_SECONDS = 5L
        const val SETTLE_MS = 250L
    }
}
