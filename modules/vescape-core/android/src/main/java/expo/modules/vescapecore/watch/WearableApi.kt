package expo.modules.vescapecore.watch

import android.content.Context
import androidx.annotation.AnyThread
import androidx.annotation.WorkerThread
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.AvailabilityException
import com.google.android.gms.common.api.CommonStatusCodes
import com.google.android.gms.tasks.Tasks
import com.google.android.gms.wearable.Wearable
import java.util.concurrent.ExecutionException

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
