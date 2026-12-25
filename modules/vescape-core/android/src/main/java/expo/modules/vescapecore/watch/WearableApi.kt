package expo.modules.vescapecore.watch

import android.content.Context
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

internal object WearableApi {
    @Volatile
    private var available: Boolean? = null

    @WorkerThread
    fun available(context: Context): Boolean = available ?: check(context.applicationContext)

    @AnyThread
    fun recheck() {
        available = null
    }

    @WorkerThread
    fun sendMessage(context: Context, nodeId: String, path: String, payload: ByteArray, timeoutS: Long): Boolean = try {
        if (available(context)) {
            Tasks.await(
                Wearable.getMessageClient(context.applicationContext).sendMessage(nodeId, path, payload),
                timeoutS,
                TimeUnit.SECONDS,
            )
            true
        } else {
            false
        }
    } catch (error: ExecutionException) {
        notSent(nodeId, path, error)
    } catch (error: TimeoutException) {
        notSent(nodeId, path, error)
    } catch (error: InterruptedException) {
        Thread.currentThread().interrupt()
        notSent(nodeId, path, error)
    }

    private fun notSent(nodeId: String, path: String, error: Exception): Boolean {
        Log.w(VESC_SESSION_TAG, "Send of $path to $nodeId failed: ${error.message}")
        return false
    }

    @WorkerThread
    private fun check(context: Context): Boolean = try {
        Tasks.await(GoogleApiAvailability.getInstance().checkApiAvailability(Wearable.getDataClient(context)))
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
