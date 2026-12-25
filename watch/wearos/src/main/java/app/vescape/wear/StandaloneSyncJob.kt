package app.vescape.wear

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import androidx.annotation.AnyThread
import androidx.annotation.MainThread

private const val SYNC_JOB_ID = 836
private const val SYNC_JOB_INTERVAL_MS = 15L * 60_000L

/**
 * TODO(watchOS parity): watchOS background sync arrives with #843.
 */
internal object StandaloneSyncJob {
    @AnyThread
    @Synchronized
    fun reconcile(appContext: Context, needed: Boolean) {
        val jobs = appContext.getSystemService(JobScheduler::class.java) ?: return
        val scheduled = jobs.getPendingJob(SYNC_JOB_ID) != null
        if (needed == scheduled) return
        if (!needed) return jobs.cancel(SYNC_JOB_ID)
        val job = JobInfo.Builder(SYNC_JOB_ID, ComponentName(appContext, StandaloneSyncJobService::class.java))
            .setPeriodic(SYNC_JOB_INTERVAL_MS)
            .setPersisted(true)
            .build()
        if (jobs.schedule(job) != JobScheduler.RESULT_SUCCESS) {
            WatchDiagnostics.post { recordStandalone("background sync not scheduled", warn = true) }
        }
    }
}

/**
 * TODO(watchOS parity): watchOS background sync arrives with #843.
 */
class StandaloneSyncJobService : JobService() {
    @MainThread
    override fun onStartJob(params: JobParameters): Boolean {
        StandaloneSyncRuntime.syncInBackground(this) { jobFinished(params, false) }
        return true
    }

    @MainThread
    override fun onStopJob(params: JobParameters): Boolean = false
}
