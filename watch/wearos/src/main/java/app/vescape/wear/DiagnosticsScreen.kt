package app.vescape.wear

import android.os.SystemClock
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.wear.compose.foundation.lazy.ScalingLazyColumn
import androidx.wear.compose.foundation.lazy.items
import androidx.wear.compose.material.MaterialTheme
import androidx.wear.compose.material.Text
import kotlinx.coroutines.delay

/**
 * @parity /watch/watchos/DiagnosticsPanel.swift `DiagnosticsPanel`
 */
@Composable
internal fun DiagnosticsScreen(standaloneActions: StandaloneActions? = null) {
    val counters by WatchDiagnostics.counters
    val events by WatchDiagnostics.events
    val link by TelemetryState.phoneLink
    val lights by BoardState.lights
    val battery by LastBatteryState.battery
    val ride by StandaloneRideState.ride
    val queue by StandaloneQueueState.snapshot
    val clock by StandaloneClockState.snapshot
    var confirmDiscardKey by remember { mutableStateOf<String?>(null) }

    var nowMs by remember { mutableLongStateOf(SystemClock.elapsedRealtime()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(1_000L)
            nowMs = SystemClock.elapsedRealtime()
        }
    }

    ScalingLazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(vertical = RIM_CLEARANCE),
    ) {
        item {
            Text(
                text = "Diagnostics",
                style = MaterialTheme.typography.title3,
                color = PrimaryText,
                textAlign = TextAlign.Center,
            )
        }
        item { StatLine("Link", link.name) }
        item { StatLine("Frames", counters.framesDecoded.toString()) }
        item { StatLine("Last frame", lastFrameLabel(counters.lastFrameAtMs, nowMs)) }
        item { StatLine("Decode fails", counters.decodeFailures.toString(), warn = counters.decodeFailures > 0) }
        if (counters.unknownPathMessages > 0) {
            item { StatLine("Other msgs", counters.unknownPathMessages.toString(), warn = true) }
        }
        item { StatLine("Battery board", battery?.boardName ?: "--") }
        item { StatLine("Battery", battery?.text ?: "--") }
        item { StatLine("Battery age", battery?.ageLabel(System.currentTimeMillis()) ?: "<1h / unknown") }
        item { StatLine("Lights", boardLightLabel(lights.lightsEnabled)) }
        item { StatLine("Headlights", boardLightLabel(lights.headlightsEnabled)) }
        item { StatLine("Lights ctrl", if (lights.lightsControllable) "yes" else "no") }
        item {
            StatLine(
                "Clock offset",
                if (clock.synced) "${clock.offsetMs}ms" else "${clock.offsetMs}ms (unsynced)",
            )
        }
        ride?.let { activeRide ->
            item {
                StatLine(
                    "Watch GPS",
                    gpsStatusShortLabel(activeRide.gpsStatus),
                    warn = activeRide.gpsStatus in setOf(
                        WatchGpsStatus.APPROXIMATE,
                        WatchGpsStatus.DENIED,
                        WatchGpsStatus.UNAVAILABLE,
                    ),
                )
            }
            activeRide.writeFailure?.let { failure ->
                item {
                    StatLine("Write error", failure, warn = true)
                }
            }
        }
        item {
            StatLine(
                "Ride storage",
                "${formatMegabytes(queue.usedBytes)} / ${formatMegabytes(queue.capBytes)} MB",
                warn = queue.storageLevel != StandaloneStorageLevel.NORMAL,
            )
        }
        standaloneStorageWarningLabel(queue)?.let { warning ->
            item {
                Text(
                    text = warning,
                    style = MaterialTheme.typography.caption3,
                    color = if (queue.storageLevel == StandaloneStorageLevel.FULL) CriticalColor else WarningColor,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 2.dp),
                )
            }
        }
        item { StatLine("Pending sync", queue.pendingCount.toString()) }
        if (queue.stagedCount > 0) {
            item { StatLine("Staged", queue.stagedCount.toString()) }
        }
        if (queue.corruptCount > 0) {
            item { StatLine("Corrupt", queue.corruptCount.toString(), warn = true) }
        }
        if (queue.pendingCount > 0 && standaloneActions != null) {
            item {
                Box(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp), contentAlignment = Alignment.Center) {
                    SmallActionPill("Sync now", SpeedColor, standaloneActions.syncNow)
                }
            }
        }
        if (queue.attentionRecords.isNotEmpty() && standaloneActions != null) {
            items(queue.attentionRecords, key = { "attn:${it.batchId}" }) { record ->
                val discardKey = "batch:${record.batchId}"
                BatchActionCard(
                    title = "${if (record.state == QueuedBatchState.BLOCKED) "Blocked" else "Rejected"} ${record.batchId.take(8)}",
                    titleColor = WarningColor,
                    reason = record.reason,
                    confirmingDiscard = confirmDiscardKey == discardKey,
                    onRetry = {
                        confirmDiscardKey = null
                        standaloneActions.retryBatch(record.batchId)
                    },
                    onRequestDiscard = { confirmDiscardKey = discardKey },
                    onCancelDiscard = { confirmDiscardKey = null },
                    onConfirmDiscard = {
                        confirmDiscardKey = null
                        standaloneActions.discardBatch(record.batchId)
                    },
                )
            }
        }
        if (queue.stagedRecords.isNotEmpty() && standaloneActions != null) {
            items(queue.stagedRecords, key = { "staged:${it.batchId}" }) { record ->
                val discardKey = "batch:${record.batchId}"
                BatchActionCard(
                    title = "Staged ${record.batchId.take(8)}",
                    titleColor = SecondaryText,
                    reason = record.reason ?: "Waiting on phone",
                    confirmingDiscard = confirmDiscardKey == discardKey,
                    onRetry = {
                        confirmDiscardKey = null
                        standaloneActions.retryBatch(record.batchId)
                    },
                    onRequestDiscard = { confirmDiscardKey = discardKey },
                    onCancelDiscard = { confirmDiscardKey = null },
                    onConfirmDiscard = {
                        confirmDiscardKey = null
                        standaloneActions.discardBatch(record.batchId)
                    },
                )
            }
        }
        if (queue.quarantinedPartials.isNotEmpty() && standaloneActions != null) {
            items(queue.quarantinedPartials, key = { "quarantine:${it.id}" }) { item ->
                val discardKey = "quarantine:${item.id}"
                BatchActionCard(
                    title = "Corrupt ${item.id.take(8)}",
                    titleColor = CriticalColor,
                    reason = item.reason,
                    confirmingDiscard = confirmDiscardKey == discardKey,
                    onRetry = null,
                    onRequestDiscard = { confirmDiscardKey = discardKey },
                    onCancelDiscard = { confirmDiscardKey = null },
                    onConfirmDiscard = {
                        confirmDiscardKey = null
                        standaloneActions.discardQuarantinedPartial(item.id)
                    },
                )
            }
        }
        item {
            Spacer(modifier = Modifier.height(6.dp))
        }
        if (events.isEmpty()) {
            item {
                Text(
                    text = "No events yet",
                    style = MaterialTheme.typography.caption2,
                    color = DimText,
                    textAlign = TextAlign.Center,
                )
            }
        } else {
            items(events) { event -> EventLine(event) }
        }
    }
}

@Composable
private fun BatchActionCard(
    title: String,
    titleColor: Color,
    reason: String?,
    confirmingDiscard: Boolean,
    onRetry: (() -> Unit)?,
    onRequestDiscard: () -> Unit,
    onCancelDiscard: () -> Unit,
    onConfirmDiscard: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            text = title,
            style = MaterialTheme.typography.caption2,
            color = titleColor,
            textAlign = TextAlign.Center,
        )
        reason?.let { detail ->
            Text(
                text = detail,
                style = MaterialTheme.typography.caption3,
                color = SecondaryText,
                textAlign = TextAlign.Center,
            )
        }
        if (confirmingDiscard) {
            Text(
                text = "Discard this ride?",
                style = MaterialTheme.typography.caption3,
                color = CriticalColor,
                textAlign = TextAlign.Center,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SmallActionPill("Keep", GuideColor, onCancelDiscard)
                SmallActionPill("Confirm", CriticalColor, onConfirmDiscard)
            }
        } else {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (onRetry != null) SmallActionPill("Retry", SpeedColor, onRetry)
                SmallActionPill("Discard", CriticalColor, onRequestDiscard)
            }
        }
    }
}

@Composable
private fun SmallActionPill(text: String, color: Color, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .heightIn(min = 32.dp)
            .clip(CircleShape)
            .background(color.copy(alpha = 0.24f))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 4.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            style = MaterialTheme.typography.caption2,
            color = PrimaryText,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun StatLine(label: String, value: String, warn: Boolean = false) {
    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp)) {
        Text(
            text = label,
            style = MaterialTheme.typography.caption2,
            color = SecondaryText,
            modifier = Modifier.weight(1f),
        )
        Text(
            text = value,
            style = MaterialTheme.typography.caption2,
            color = if (warn) WarningColor else PrimaryText,
        )
    }
}

@Composable
private fun EventLine(event: DiagnosticEvent) {
    Row(modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
        Text(
            text = formatClock(event.atMs, SettingsState.settings.value.timeFormat, withSeconds = true),
            style = MaterialTheme.typography.caption3,
            color = DimText,
        )
        Spacer(modifier = Modifier.width(6.dp))
        Text(
            text = event.text,
            style = MaterialTheme.typography.caption3,
            color = if (event.warn) WarningColor else SecondaryText,
            modifier = Modifier.weight(1f),
        )
    }
}

private fun gpsStatusShortLabel(status: WatchGpsStatus): String = when (status) {
    WatchGpsStatus.ACTIVE -> "active"
    WatchGpsStatus.WAITING -> "waiting"
    WatchGpsStatus.APPROXIMATE -> "approximate"
    WatchGpsStatus.DENIED -> "denied"
    WatchGpsStatus.UNAVAILABLE -> "unavailable"
    WatchGpsStatus.OFF -> "off"
}

/**
 * @parity /watch/watchos/DiagnosticsPanel.swift `lightLabel`
 */
private fun boardLightLabel(value: Boolean?): String = when (value) {
    true -> "on"
    false -> "off"
    null -> "?"
}

private fun lastFrameLabel(lastFrameAtMs: Long?, nowMs: Long): String {
    if (lastFrameAtMs == null) return "never"
    return "${((nowMs - lastFrameAtMs).coerceAtLeast(0L)) / 1000}s ago"
}

private val RIM_CLEARANCE = 28.dp
