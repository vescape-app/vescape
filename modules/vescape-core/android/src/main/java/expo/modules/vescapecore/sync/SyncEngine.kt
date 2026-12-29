package expo.modules.vescapecore.sync

/**
 * @parity /modules/vescape-core/ios/sync/SyncEngine.swift `SyncEnvironment`
 */
data class SyncEnvironment(
  val ridingSamples: Boolean,
  val online: Boolean,
  val wifiOnly: Boolean,
  val onWifi: Boolean,
  val credentialReady: Boolean,
  val onlineBlocked: Boolean,
  val syncEnabled: Boolean = true,
  val ridesSyncEnabled: Boolean = false,
  val placesSyncEnabled: Boolean = false,
  val accountId: String? = null,
  val serverBaseUrl: String? = null,
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncEngine.swift `SyncPendingSnapshot`
 */
data class SyncPendingSnapshot(
  val fenceTicket: Long,
  val tiers: Set<SyncTier>,
  val tables: List<SyncPendingTable>,
  val skippedAdvances: Map<SyncTable, Long> = emptyMap(),
)

/** @parity /modules/vescape-core/ios/sync/SyncEngine.swift `SyncPushCommit` */
internal data class SyncPushCommit(
  val advances: Map<SyncTable, Long>,
  val syncedChunks: List<SyncUploadedChunk> = emptyList(),
  val chunkBase: Boolean? = null,
)

/**
 * @parity /modules/vescape-core/ios/sync/SyncEngine.swift `SyncSource`
 */
internal interface SyncSource {
  fun generation(): Long
  fun fenceTicket(): Long
  suspend fun binding(): SyncBinding?
  suspend fun pendingCount(tiers: Set<SyncTier>): Int
  suspend fun pending(rowCap: Int, tiers: Set<SyncTier>): SyncPendingSnapshot
  suspend fun commit(fenceTicket: Long, tiers: Set<SyncTier>, push: SyncPushCommit): Boolean
  suspend fun markChunkBaseUnsupported(fenceTicket: Long): Boolean
  suspend fun pullCursor(tier: SyncTier): Long
  suspend fun applyPull(page: SyncPullPage, fenceTicket: Long, binding: SyncBinding): SyncPullResult
  suspend fun recordPermanentFailure(reason: SyncPauseReason, detail: String)
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncEngine.swift `SyncTransport`
 */
interface SyncTransport {
  suspend fun send(body: String, replicaId: String?): SyncResponse
  suspend fun pull(tier: SyncTier, afterSeq: Long, limit: Int, replicaId: String?): SyncResponse
  suspend fun deleteCopy(scope: SyncDeleteScope): SyncResponse
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncEngine.swift `SyncPass`
 */
internal sealed interface SyncPass {
  data object Idle : SyncPass
  data object Retry : SyncPass
  data class Sent(val rowCount: Int, val morePending: Boolean, val conflicted: Boolean = false) : SyncPass
  data class Pulled(val result: SyncPullResult, val hasMore: Boolean) : SyncPass
  data class Waiting(val atMs: Long) : SyncPass
  data class Paused(val reason: SyncPauseReason) : SyncPass
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncEngine.swift `SyncTransferTotals`
 */
internal data class SyncTransferTotals(
  val uploadedRows: Int = 0,
  val downloadedRows: Int = 0,
  val requests: Int = 0,
  val failedRequests: Int = 0,
) {
  val movedData: Boolean get() = uploadedRows > 0 || downloadedRows > 0
}

/**
 * @parity /modules/vescape-core/ios/sync/SyncEngine.swift `SyncEngine`
 */
internal class SyncEngine(
  private val source: SyncSource,
  private val transport: SyncTransport,
  private val environment: () -> SyncEnvironment,
  private val clock: () -> Long = { System.currentTimeMillis() },
) {
  private var pause: SyncPauseReason? = null
  private var retryAtMs: Long = 0L
  private var backoffMs: Long = 0L
  private var serverUnreachable: Boolean = false
  private var byteTarget: Int = MAX_SYNC_BATCH_BYTES
  private var pullLimit: Int = MAX_SYNC_BATCH_ROWS
  private var totals = SyncTransferTotals()

  fun takeTotals(): SyncTransferTotals = totals.also { totals = SyncTransferTotals() }

  fun currentPause(): SyncPauseReason? = pause

  fun currentRetryAtMs(): Long = retryAtMs

  fun isServerUnreachable(): Boolean = serverUnreachable

  fun resume() {
    pause = null
    retryAtMs = 0L
    serverUnreachable = false
    backoffMs = 0L
    byteTarget = MAX_SYNC_BATCH_BYTES
    pullLimit = MAX_SYNC_BATCH_ROWS
  }

  fun clearBackoff() {
    retryAtMs = 0L
    serverUnreachable = false
    backoffMs = 0L
  }

  suspend fun runOnce(): SyncPass {
    val env = environment()
    val tiers = SyncPolicy.uploadTiers(env)
    val pendingRows = try {
      source.pendingCount(tiers)
      // intentional-suppression: DB read failure backs off instead of aborting the drain loop
    } catch (_: Exception) {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
    val decision = SyncPolicy.decide(
      SyncState(
        nowMs = clock(),
        pendingRows = pendingRows,
        ridingSamples = env.ridingSamples,
        online = env.online,
        credentialReady = env.credentialReady,
        onlineBlocked = env.onlineBlocked,
        syncEnabled = env.syncEnabled,
        pause = pause,
        retryAtMs = retryAtMs,
      ),
    )
    return when (decision) {
      is SyncDecision.Paused -> SyncPass.Paused(decision.reason)
      is SyncDecision.Wait -> SyncPass.Waiting(decision.atMs)
      SyncDecision.SendNow -> send(tiers)
    }
  }

  suspend fun pull(tier: SyncTier): SyncPass {
    val generation = source.generation()
    val binding: SyncBinding
    val afterSeq: Long
    try {
      binding = source.binding() ?: return SyncPass.Idle
      afterSeq = source.pullCursor(tier)
      // intentional-suppression: DB read failure backs off instead of aborting the drain loop
    } catch (_: Exception) {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
    val fenceTicket = source.fenceTicket()
    totals = totals.copy(requests = totals.requests + 1)
    val response = transport.pull(tier, afterSeq, pullLimit, binding.replicaId.ifEmpty { null })
    if (source.generation() != generation) return SyncPass.Idle
    if (response !is SyncResponse.Accepted) {
      if (response is SyncResponse.Transient) {
        pullLimit = maxOf(pullLimit / 2, MIN_PULL_LIMIT)
      }
      return fail(response, "pull:")
    }

    val page = SyncPullPage.parse(response.body) ?: return pauseWith(SyncPauseReason.PROTOCOL, "pull:invalidPage")
    if (page.tier != tier || page.nextSeq < afterSeq || (page.hasMore && page.nextSeq == afterSeq)) {
      return pauseWith(SyncPauseReason.PROTOCOL, "pull:cursorMismatch")
    }
    val result = try {
      source.applyPull(page, fenceTicket, binding)
      // intentional-suppression: DB write failure backs off and retries the same page from the unchanged cursor
    } catch (_: Exception) {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
    if (!result.applied) return SyncPass.Idle
    totals = totals.copy(downloadedRows = totals.downloadedRows + result.appliedRows)
    backoffMs = 0L
    retryAtMs = 0L
    serverUnreachable = false
    pullLimit = MAX_SYNC_BATCH_ROWS
    return SyncPass.Pulled(result, page.hasMore)
  }

  private suspend fun send(tiers: Set<SyncTier>): SyncPass {
    val generation = source.generation()
    val replicaId: String?
    val snapshot = try {
      replicaId = source.binding()?.replicaId?.ifEmpty { null }
      source.pending(MAX_SYNC_BATCH_ROWS, tiers)
    } catch (e: SyncProtocolException) {
      return pauseWith(SyncPauseReason.PROTOCOL, "${e.table.wire}.${e.field}")
      // intentional-suppression: DB read failure backs off instead of aborting the drain loop
    } catch (_: Exception) {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }

    return when (val built = SyncBatchBuilder.build(snapshot.tables, MAX_SYNC_BATCH_ROWS, byteTarget)) {
      SyncBatchBuild.Empty -> {
        if (snapshot.skippedAdvances.isNotEmpty()) {
          try {
            source.commit(snapshot.fenceTicket, snapshot.tiers, SyncPushCommit(snapshot.skippedAdvances))
          } catch (_: Exception) {
            backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
            return backOff(backoffMs)
          }
        }
        SyncPass.Idle
      }
      is SyncBatchBuild.RowTooLarge ->
        pauseWith(SyncPauseReason.ROW_TOO_LARGE, "${built.table.wire}@${built.cursor}")
      is SyncBatchBuild.Ready -> deliver(built, generation, snapshot, replicaId)
    }
  }

  private suspend fun deliver(
    batch: SyncBatchBuild.Ready,
    generation: Long,
    snapshot: SyncPendingSnapshot,
    replicaId: String?,
  ): SyncPass {
    totals = totals.copy(requests = totals.requests + 1)
    val response = transport.send(batch.body, replicaId)
    if (source.generation() != generation) return SyncPass.Idle

    return when (response) {
      is SyncResponse.Accepted -> accept(batch, response.body, snapshot)
      SyncResponse.TooLarge -> shrink(batch)
      is SyncResponse.Transient -> {
        byteTarget = maxOf(byteTarget / 2, MIN_BYTE_TARGET)
        fail(response, "")
      }
      is SyncResponse.Invalid ->
        if (batch.chunks.isNotEmpty() && response.status == 400) rejectedWithBase(response, snapshot.fenceTicket, replicaId)
        else fail(response, "")
      else -> fail(response, "")
    }
  }

  private suspend fun rejectedWithBase(response: SyncResponse.Invalid, fenceTicket: Long, replicaId: String?): SyncPass {
    val generation = source.generation()
    return try {
      val afterSeq = source.pullCursor(SyncTier.CORE)
      totals = totals.copy(requests = totals.requests + 1)
      val probe = transport.pull(SyncTier.CORE, afterSeq, MIN_PULL_LIMIT, replicaId)
      if (source.generation() != generation) return SyncPass.Idle
      when (probe) {
        is SyncResponse.Unauthorized, is SyncResponse.RateLimited, is SyncResponse.Transient -> fail(probe, "pull:")
        is SyncResponse.Invalid, SyncResponse.TooLarge -> fail(response, "")
        is SyncResponse.Accepted -> {
          val page = SyncPullPage.parse(probe.body)
          when {
            page == null || page.chunkBase -> fail(response, "")
            source.markChunkBaseUnsupported(fenceTicket) -> SyncPass.Retry
            else -> SyncPass.Idle
          }
        }
      }
      // intentional-suppression: DB failure backs off instead of aborting the drain loop
    } catch (_: Exception) {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      backOff(backoffMs)
    }
  }

  private suspend fun fail(response: SyncResponse, detailPrefix: String): SyncPass = when (response) {
    is SyncResponse.Unauthorized -> {
      pause = SyncPauseReason.AUTHENTICATION
      if (!response.finalAfterDeletion) {
        source.recordPermanentFailure(SyncPauseReason.AUTHENTICATION, "${detailPrefix}401")
      }
      SyncPass.Paused(SyncPauseReason.AUTHENTICATION)
    }
    is SyncResponse.Invalid -> pauseWith(SyncPauseReason.PROTOCOL, "$detailPrefix${response.status}:${response.error}")
    is SyncResponse.RateLimited -> backOff(maxOf(response.retryAfterMs, 0L), serverFailed = true)
    is SyncResponse.Transient ->
      backOff(SyncPolicy.nextBackoffMs(backoffMs).also { backoffMs = it }, serverFailed = true)
    SyncResponse.TooLarge -> pauseWith(SyncPauseReason.PROTOCOL, "${detailPrefix}413")
    is SyncResponse.Accepted -> pauseWith(SyncPauseReason.PROTOCOL, "${detailPrefix}unexpectedAccepted")
  }

  private suspend fun accept(
    batch: SyncBatchBuild.Ready,
    body: String,
    snapshot: SyncPendingSnapshot,
  ): SyncPass {
    val reply = SyncAccepted.parse(body)
    if (
      reply == null || !SyncAccepted.matches(batch.counts, reply.accepted) ||
      !batch.chunks.mapTo(HashSet()) { it.key }.containsAll(reply.chunkConflicts)
    ) {
      return pauseWith(SyncPauseReason.PROTOCOL, "acceptedMismatch")
    }
    val mergedAdvances = LinkedHashMap(snapshot.skippedAdvances)
    for ((table, cursor) in batch.advances) {
      mergedAdvances[table] = maxOf(mergedAdvances[table] ?: 0L, cursor)
    }
    val committed = try {
      source.commit(
        snapshot.fenceTicket,
        snapshot.tiers,
        SyncPushCommit(mergedAdvances, batch.chunks.filter { it.key !in reply.chunkConflicts }, reply.chunkBase),
      )
    } catch (_: Exception) {
      backoffMs = SyncPolicy.nextBackoffMs(backoffMs)
      return backOff(backoffMs)
    }
    if (!committed) return SyncPass.Idle
    val dataRows = batch.rowCount - (batch.counts[SyncTable.DIAGNOSTIC_EVENTS] ?: 0)
    totals = totals.copy(uploadedRows = totals.uploadedRows + dataRows)

    backoffMs = 0L
    retryAtMs = 0L
    serverUnreachable = false
    byteTarget = MAX_SYNC_BATCH_BYTES
    val remaining = try {
      source.pendingCount(snapshot.tiers)
      // intentional-suppression: post-commit pending count check is advisory and next loop pass recounts
    } catch (_: Exception) {
      0
    }
    return SyncPass.Sent(batch.rowCount, morePending = remaining > 0, conflicted = reply.chunkConflicts.isNotEmpty())
  }

  private suspend fun shrink(batch: SyncBatchBuild.Ready): SyncPass {
    val table = batch.counts.keys.first()
    val detail = "${table.wire}@${batch.advances.getValue(table)}"
    if (batch.rowCount <= 1 || byteTarget <= MIN_BYTE_TARGET) {
      return pauseWith(SyncPauseReason.ROW_TOO_LARGE, detail)
    }
    byteTarget = maxOf(byteTarget / 2, MIN_BYTE_TARGET)
    return SyncPass.Retry
  }

  private fun backOff(delayMs: Long, serverFailed: Boolean = false): SyncPass {
    serverUnreachable = serverFailed
    if (serverFailed) totals = totals.copy(failedRequests = totals.failedRequests + 1)
    retryAtMs = clock() + delayMs
    return SyncPass.Waiting(retryAtMs)
  }

  private suspend fun pauseWith(reason: SyncPauseReason, detail: String): SyncPass {
    pause = reason
    source.recordPermanentFailure(reason, detail)
    return SyncPass.Paused(reason)
  }

  private companion object {
    const val MIN_BYTE_TARGET = 16 * 1024
    const val MIN_PULL_LIMIT = 25
  }
}
