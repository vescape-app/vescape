package app.vescape.wear

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.PagerDefaults
import androidx.compose.foundation.pager.VerticalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.wear.compose.foundation.BasicSwipeToDismissBox
import androidx.wear.compose.foundation.edgeSwipeToDismiss
import androidx.wear.compose.foundation.rememberSwipeToDismissBoxState
import androidx.wear.compose.material.MaterialTheme
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * @parity /watch/watchos/MirrorScreen.swift `MirrorScreen`
 */
@Composable
internal fun MirrorScreen(
    sender: CommandSender,
    standaloneActions: StandaloneActions,
    ambient: AmbientMode = AmbientOff,
    onRequestClose: () -> Unit = {},
) {
    val isAmbient = ambient.active
    val state by TelemetryState.mirrorState
    val ride by StandaloneRideState.ride
    val offer by StandaloneOfferState.offer
    val rideFailure by StandaloneRideState.failure
    val standaloneNotice by StandaloneRideState.notice
    val riding = ride != null
    val handover = standaloneNotice?.takeIf { !riding && !isAmbient && (it.overMirror || state.status != MirrorStatus.LIVE) }
    val controlPages by rememberUpdatedState(if (riding) STANDALONE_CONTROL_PAGES else MIRROR_CONTROL_PAGES)
    val offering = !riding && !isAmbient && state.status != MirrorStatus.LIVE &&
        (offer != StandaloneOffer.Hidden || (rideFailure != null && state.frame == null))
    val standalonePrompt = handover != null || offering || (riding && state.frame == null)
    var showClosePrompt by remember { mutableStateOf(false) }
    var controlHeld by remember { mutableStateOf(false) }
    val joined by remember { derivedStateOf { RideTogetherState.group.value != null } }
    val verticalPagerState = rememberPagerState(
        initialPage = VERTICAL_PAGE_GAUGES,
        pageCount = { if (joined) VERTICAL_PAGE_COUNT_JOINED else VERTICAL_PAGE_COUNT },
    )
    val verticalPosition = {
        verticalPagerState.currentPage + verticalPagerState.currentPageOffsetFraction
    }
    val navFocus = { (verticalPosition() - VERTICAL_PAGE_GAUGES).coerceIn(0f, 1f) }
    val groupFocus = { (verticalPosition() - VERTICAL_PAGE_NAV).coerceIn(0f, 1f) }
    val controlPagerState = rememberPagerState(pageCount = { controlPages.size })
    val scope = rememberCoroutineScope()
    val rideNotice by RideNoticeState.card
    val onGauges = verticalPagerState.currentPage == VERTICAL_PAGE_GAUGES
    val radarVisible = !isAmbient && verticalPagerState.currentPage == VERTICAL_PAGE_RADAR
    val groupPageSettled by remember(verticalPagerState, isAmbient) {
        derivedStateOf {
            !isAmbient &&
                verticalPagerState.currentPage == VERTICAL_PAGE_GROUP &&
                !verticalPagerState.isScrollInProgress &&
                verticalPagerState.currentPageOffsetFraction == 0f
        }
    }

    BackHandler(enabled = showClosePrompt) {
        showClosePrompt = false
    }
    BackHandler(enabled = !showClosePrompt && !onGauges) {
        scope.launch { verticalPagerState.animateScrollToPage(VERTICAL_PAGE_GAUGES) }
    }
    BackHandler(enabled = !showClosePrompt && onGauges) {
        showClosePrompt = true
    }

    val hideRideNotice = {
        rideNotice?.let { notice ->
            MirrorIntakeState.apply { hideRideNotice(notice.id, notice.rev) }
            sender.sendDismissNotice(notice.id, notice.rev)
        }
        showClosePrompt = false
        scope.launch {
            verticalPagerState.scrollToPage(VERTICAL_PAGE_GAUGES)
            controlPagerState.scrollToPage(CONTROL_PAGE_GAUGES)
        }
        Unit
    }
    BackHandler(enabled = rideNotice != null, onBack = hideRideNotice)

    LaunchedEffect(riding) {
        controlHeld = false
        controlPagerState.scrollToPage(CONTROL_PAGE_GAUGES)
    }

    LaunchedEffect(joined) {
        if (!joined && verticalPagerState.currentPage > VERTICAL_PAGE_NAV) {
            verticalPagerState.scrollToPage(VERTICAL_PAGE_NAV)
        }
    }

    LaunchedEffect(isAmbient) {
        while (true) {
            delay(if (isAmbient) AMBIENT_REFRESH_INTERVAL_MS else WATCH_FRAME_INTERVAL_MS)
            TelemetryState.refresh()
        }
    }

    MaterialTheme(typography = WatchTypography.material) {
        Box(modifier = Modifier.fillMaxSize()) {
            when {
                showClosePrompt -> Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    ClosePrompt(riding = ride != null, onStay = { showClosePrompt = false }, onClose = onRequestClose)
                }
                else -> {
                    val dismissState = rememberSwipeToDismissBoxState()
                    var dismissEnabled by remember { mutableStateOf(true) }
                    var lastTouchMs by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
                    val controlFocus = {
                        (controlPagerState.currentPage + controlPagerState.currentPageOffsetFraction)
                            .coerceIn(0f, 1f)
                    }
                    val weatherFocus = { (VERTICAL_PAGE_GAUGES - verticalPosition()).coerceIn(0f, 1f) }
                    LaunchedEffect(isAmbient) {
                        if (!isAmbient) return@LaunchedEffect
                        verticalPagerState.scrollToPage(VERTICAL_PAGE_GAUGES)
                        controlPagerState.scrollToPage(CONTROL_PAGE_GAUGES)
                    }
                    val activePage by remember(controlPagerState) {
                        derivedStateOf {
                            controlPages.getOrNull(controlPagerState.currentPage).takeIf {
                                !controlPagerState.isScrollInProgress &&
                                    controlPagerState.currentPageOffsetFraction == 0f
                            }
                        }
                    }
                    val weatherTappable by remember(controlPagerState, verticalPagerState, isAmbient) {
                        derivedStateOf {
                            !isAmbient &&
                                activePage == ControlPage.GAUGES &&
                                !verticalPagerState.isScrollInProgress &&
                                verticalPagerState.currentPage == VERTICAL_PAGE_GAUGES
                        }
                    }
                    LaunchedEffect(
                        controlPagerState.isScrollInProgress,
                        verticalPagerState.isScrollInProgress,
                    ) {
                        if (!controlPagerState.isScrollInProgress &&
                            controlPagerState.currentPageOffsetFraction == 0f &&
                            !verticalPagerState.isScrollInProgress &&
                            verticalPagerState.currentPageOffsetFraction == 0f
                        ) {
                            dismissEnabled = controlPagerState.currentPage == CONTROL_PAGE_GAUGES &&
                                verticalPagerState.currentPage == VERTICAL_PAGE_GAUGES
                        }
                    }
                    LaunchedEffect(lastTouchMs, controlHeld, isAmbient) {
                        if (controlHeld || isAmbient) return@LaunchedEffect
                        delay(CONTROL_IDLE_RETURN_MS)
                        if (controlPagerState.currentPage != CONTROL_PAGE_GAUGES) {
                            controlPagerState.animateScrollToPage(CONTROL_PAGE_GAUGES)
                        }
                    }
                    BasicSwipeToDismissBox(
                        onDismissed = { showClosePrompt = true },
                        state = dismissState,
                        userSwipeEnabled = dismissEnabled && !isAmbient,
                    ) { isBackground ->
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .pointerInput(Unit) {
                                    awaitPointerEventScope {
                                        while (true) {
                                            awaitPointerEvent(PointerEventPass.Initial)
                                            lastTouchMs = SystemClock.elapsedRealtime()
                                        }
                                    }
                                },
                            contentAlignment = Alignment.Center,
                        ) {
                            if (isBackground) {
                                ClosePrompt(riding = ride != null, onStay = { showClosePrompt = false }, onClose = onRequestClose)
                            } else {
                                VerticalPager(
                                    state = verticalPagerState,
                                    userScrollEnabled = !isAmbient && !controlHeld && activePage == ControlPage.GAUGES,
                                    flingBehavior = PagerDefaults.flingBehavior(
                                        state = verticalPagerState,
                                        snapPositionalThreshold = PAGE_SNAP_THRESHOLD,
                                    ),
                                    modifier = Modifier.fillMaxSize(),
                                ) { verticalPage ->
                                    when (verticalPage) {
                                        VERTICAL_PAGE_RADAR -> RadarScreen(visible = radarVisible)
                                        VERTICAL_PAGE_WEATHER -> WeatherScreen()
                                        VERTICAL_PAGE_NAV -> Unit
                                        VERTICAL_PAGE_GROUP -> RideTogetherPage(settled = groupPageSettled)
                                        else -> HorizontalPager(
                                            state = controlPagerState,
                                            userScrollEnabled = !isAmbient && !controlHeld,
                                            modifier = Modifier
                                                .fillMaxSize()
                                                .then(
                                                    if (dismissEnabled) {
                                                        Modifier.edgeSwipeToDismiss(dismissState)
                                                    } else {
                                                        Modifier
                                                    },
                                                ),
                                        ) { page ->
                                            Box(
                                                modifier = Modifier.fillMaxSize(),
                                                contentAlignment = Alignment.Center,
                                            ) {
                                                when (controlPages.getOrNull(page)) {
                                                    ControlPage.GAUGES -> {
                                                        val linking = ride
                                                        when {
                                                            !standalonePrompt -> Unit
                                                            linking != null -> StandaloneLinkLayout(
                                                                ride = linking,
                                                                ambient = ambient,
                                                                actions = standaloneActions,
                                                            )
                                                            handover != null -> StandaloneNoticeLayout(handover)
                                                            else -> StandaloneOfferLayout(
                                                                offer = offer,
                                                                failure = rideFailure,
                                                                actions = standaloneActions,
                                                            )
                                                        }
                                                    }
                                                    ControlPage.RIDE -> ride?.let {
                                                        StandaloneRidePage(ride = it, actions = standaloneActions)
                                                    }
                                                    ControlPage.TILT -> if (riding) {
                                                        StandaloneUnavailablePage("Remote Tilt")
                                                    } else {
                                                        TiltScreen(
                                                            sender = sender,
                                                            interactionEnabled = !isAmbient && activePage == ControlPage.TILT,
                                                            onHoldChanged = { controlHeld = it },
                                                        )
                                                    }
                                                    ControlPage.MOVE -> if (riding) {
                                                        StandaloneUnavailablePage("Board Move")
                                                    } else {
                                                        MoveScreen(
                                                            sender = sender,
                                                            interactionEnabled = !isAmbient && activePage == ControlPage.MOVE,
                                                            onHoldChanged = { controlHeld = it },
                                                        )
                                                    }
                                                    ControlPage.LIGHTS -> LightsScreen(
                                                        onLights = if (riding) {
                                                            StandaloneRideService::setLights
                                                        } else {
                                                            sender::sendLights
                                                        },
                                                        interactionEnabled = !isAmbient && activePage == ControlPage.LIGHTS,
                                                    )
                                                    ControlPage.DIAGNOSTICS -> DiagnosticsScreen(standaloneActions)
                                                    null -> Unit
                                                }
                                            }
                                        }
                                    }
                                }
                                MirrorContent(
                                    state = state,
                                    ambient = ambient,
                                    focus = navFocus,
                                    controlFocus = controlFocus,
                                    weatherFocus = weatherFocus,
                                    groupFocus = groupFocus,
                                    standalonePrompt = standalonePrompt,
                                    riding = riding,
                                    onWeatherClick = if (weatherTappable && !standalonePrompt) {
                                        {
                                            scope.launch {
                                                verticalPagerState.animateScrollToPage(VERTICAL_PAGE_WEATHER)
                                            }
                                        }
                                    } else {
                                        null
                                    },
                                )
                            }
                        }
                    }
                }
            }
            rideNotice?.let { RideNoticeCard(it, ambient, onTap = hideRideNotice) }
        }
    }
}

private const val PAGE_SNAP_THRESHOLD = 0.25f

private const val CONTROL_IDLE_RETURN_MS = 45_000L

private const val VERTICAL_PAGE_RADAR = 0
private const val VERTICAL_PAGE_WEATHER = 1
private const val VERTICAL_PAGE_GAUGES = 2
private const val VERTICAL_PAGE_NAV = 3
private const val VERTICAL_PAGE_GROUP = 4
private const val VERTICAL_PAGE_COUNT = 4
private const val VERTICAL_PAGE_COUNT_JOINED = VERTICAL_PAGE_GROUP + 1

private const val CONTROL_PAGE_GAUGES = 0

private enum class ControlPage { GAUGES, RIDE, TILT, MOVE, LIGHTS, DIAGNOSTICS }

private val STANDALONE_CONTROL_PAGES = ControlPage.entries.toList()
private val MIRROR_CONTROL_PAGES = STANDALONE_CONTROL_PAGES - ControlPage.RIDE

@Composable
private fun MirrorContent(
    state: MirrorState,
    ambient: AmbientMode,
    standalonePrompt: Boolean,
    riding: Boolean,
    focus: () -> Float = { 0f },
    controlFocus: () -> Float = { 0f },
    weatherFocus: () -> Float = { 0f },
    groupFocus: () -> Float = { 0f },
    onWeatherClick: (() -> Unit)? = null,
) {
    val link by TelemetryState.phoneLink
    val notice = if (riding || standalonePrompt) null else MirrorStateReducer.linkNotice(state.status, link)
    FrameLayout(
        frame = state.frame ?: EMPTY_FRAME,
        muted = state.status == MirrorStatus.STALE,
        focus = focus,
        controlFocus = controlFocus,
        weatherFocus = weatherFocus,
        groupFocus = groupFocus,
        onWeatherClick = onWeatherClick,
        ambient = ambient,
        showReadouts = notice == null && !standalonePrompt,
        prompting = standalonePrompt,
    )
    if (notice != null) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = fadeOut(maxOf(focus(), controlFocus(), weatherFocus())) },
            contentAlignment = Alignment.Center,
        ) {
            DisconnectedLayout(notice, ambient)
        }
    }
}

private val EMPTY_FRAME = WatchFrame(
    speed = null,
    duty = null,
    battery = null,
    motorTemp = null,
    ctrlTemp = null,
    stale = false,
)

/**
 * @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/watch/WatchMirrorCoordinator.kt `WATCH_FRAME_AMBIENT_INTERVAL_MS`
 */
private const val AMBIENT_REFRESH_INTERVAL_MS = 10_000L
