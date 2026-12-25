package app.vescape.wear

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text
import app.vescape.core.connection.BoardPhase
import app.vescape.core.standalone.StandaloneBoard

internal class StandaloneActions(
    val connect: (boardId: String) -> Unit,
    val unblock: (StandaloneRadio) -> Unit,
    val disconnect: () -> Unit,
)

internal fun standalonePhaseLabel(phase: BoardPhase, boardName: String): String = when (phase) {
    BoardPhase.Connected -> "Riding $boardName"
    BoardPhase.Stale, BoardPhase.Reconnecting, BoardPhase.Rescanning -> "Reconnecting to $boardName"
    else -> "Connecting to $boardName"
}

/**
 * TODO(watchOS parity): the watchOS Connect prompt arrives with its standalone host (#844).
 */
@Composable
internal fun StandaloneOfferLayout(offer: StandaloneOffer, failure: String?, actions: StandaloneActions) {
    StandaloneColumn {
        failure?.let { StandaloneTitle(it) }
        when (offer) {
            StandaloneOffer.Hidden -> StandaloneCaption("Board not nearby")
            is StandaloneOffer.Blocked -> {
                if (failure == null) StandaloneTitle("Ride without phone")
                StandaloneCaption(blockedCaption(offer.radio))
                StandalonePill(blockedAction(offer.radio), SpeedColor) { actions.unblock(offer.radio) }
            }
            is StandaloneOffer.Connect -> {
                val single = offer.boards.singleOrNull()
                if (single != null) {
                    StandalonePill("Connect to ${single.name}", SpeedColor) { actions.connect(single.id) }
                    lastBatteryLabel(single)?.let { StandaloneCaption(it) }
                } else {
                    if (failure == null) StandaloneTitle("Connect to")
                    offer.boards.forEach { board ->
                        StandalonePill(board.name, SpeedColor) { actions.connect(board.id) }
                    }
                }
            }
        }
    }
}

@Composable
internal fun StandaloneLinkLayout(ride: StandaloneRide, ambient: AmbientMode, actions: StandaloneActions) {
    StandaloneColumn {
        StandaloneTitle(standalonePhaseLabel(ride.phase, ride.boardName), ambient.readout(PrimaryText))
        if (!ambient.active) StandalonePill("Cancel", GuideColor, actions.disconnect)
    }
}

@Composable
internal fun StandaloneRidePage(ride: StandaloneRide, actions: StandaloneActions) {
    StandaloneColumn {
        StandaloneTitle("Riding without phone")
        StandaloneCaption(ride.boardName)
        StandalonePill("Disconnect", CriticalColor, actions.disconnect)
        StandaloneCaption(
            "Needs the phone: Board Move, Remote Tilt, Tunes, External Batteries, Accessories, " +
                "Ride Together, Navigation rerouting",
        )
    }
}

@Composable
internal fun StandaloneUnavailablePage(feature: String) {
    StandaloneColumn {
        StandaloneTitle(feature)
        StandaloneCaption("Not available without phone")
    }
}

private fun blockedCaption(radio: StandaloneRadio): String = when (radio) {
    StandaloneRadio.BLUETOOTH_OFF -> "Bluetooth is off"
    StandaloneRadio.LOCATION_OFF -> "Location is off"
    StandaloneRadio.PERMISSION_MISSING, StandaloneRadio.READY -> "Let the watch find your Board"
}

private fun blockedAction(radio: StandaloneRadio): String = when (radio) {
    StandaloneRadio.BLUETOOTH_OFF, StandaloneRadio.LOCATION_OFF -> "Settings"
    StandaloneRadio.PERMISSION_MISSING, StandaloneRadio.READY -> "Allow"
}

private fun lastBatteryLabel(board: StandaloneBoard): String? =
    board.lastBattery?.let { "Last battery ${batteryPercent(it.percent)}" }

@Composable
private fun StandaloneColumn(content: @Composable () -> Unit) {
    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(
            modifier = Modifier
                .verticalScroll(rememberScrollState())
                .padding(horizontal = SIDE_INSET, vertical = END_INSET),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            content()
        }
    }
}

@Composable
private fun StandaloneTitle(text: String, color: Color = PrimaryText) = Text(
    text = text,
    style = MaterialTheme.typography.title3,
    color = color,
    textAlign = TextAlign.Center,
)

@Composable
private fun StandaloneCaption(text: String) = Text(
    text = text,
    style = MaterialTheme.typography.caption2,
    color = SecondaryText,
    textAlign = TextAlign.Center,
)

@Composable
private fun StandalonePill(text: String, color: Color, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .widthIn(min = 96.dp)
            .heightIn(min = 48.dp)
            .clip(CircleShape)
            .background(color.copy(alpha = 0.24f))
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.button,
            color = PrimaryText,
            textAlign = TextAlign.Center,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

private val SIDE_INSET = 36.dp
private val END_INSET = 44.dp
