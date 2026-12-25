package expo.modules.vescapecore.watch

import android.content.Context
import android.os.SystemClock
import android.util.Log
import androidx.annotation.AnyThread
import androidx.annotation.WorkerThread
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.AvailabilityException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import expo.modules.vescapecore.service.VESC_SESSION_TAG
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

internal enum class WearSend { SENT, NOT_SENT, TIMED_OUT }

internal object WearableApi {
    @Volatile
    private var available: Boolean? = null

    @WorkerThread
    fun available(context: Context, timeoutMs: Long = Long.MAX_VALUE): Boolean =
        available ?: check(context.applicationContext, timeoutMs)

    @AnyThread
    fun recheck() {
        available = null
    }

    @WorkerThread
    fun sendMessage(context: Context, nodeId: String, path: String, payload: ByteArray, timeoutMs: Long): WearSend {
        val deadlineMs = SystemClock.elapsedRealtime() + timeoutMs
        return try {
            if (available(context, timeoutMs)) {
                Tasks.await(
                    Wearable.getMessageClient(context.applicationContext).sendMessage(nodeId, path, payload),
                    deadlineMs - SystemClock.elapsedRealtime(),
                    TimeUnit.MILLISECONDS,
                )
                WearSend.SENT
            } else {
                WearSend.NOT_SENT
            }
        } catch (error: ExecutionException) {
            failed(nodeId, path, error, WearSend.NOT_SENT)
        } catch (error: TimeoutException) {
            failed(nodeId, path, error, WearSend.TIMED_OUT)
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
            failed(nodeId, path, error, WearSend.NOT_SENT)
        }
    }

    private fun failed(nodeId: String, path: String, error: Exception, result: WearSend): WearSend {
        Log.w(VESC_SESSION_TAG, "Send of $path to $nodeId failed: ${error.message}")
        return result
    }

    @WorkerThread
    private fun check(context: Context, timeoutMs: Long): Boolean = try {
        Tasks.await(
            GoogleApiAvailability.getInstance().checkApiAvailability(Wearable.getDataClient(context)),
            timeoutMs,
            TimeUnit.MILLISECONDS,
        )
        true.also { available = it }
    } catch (error: ExecutionException) {
        if (unavailable(error.cause)) false.also { available = it } else true
    } catch (_: InterruptedException) {
        Thread.currentThread().interrupt()
        false
    }

    private fun unavailable(cause: Throwable?): Boolean = when (cause) {
        is AvailabilityException -> true
        is ApiException -> cause.statusCode == CommonStatusCodes.API_NOT_CONNECTED
        else -> false
    }
}
