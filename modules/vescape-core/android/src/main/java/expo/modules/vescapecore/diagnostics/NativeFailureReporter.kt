package expo.modules.vescapecore.diagnostics

import io.sentry.Sentry
import io.sentry.SentryLevel

internal data class NativeFailureReport(
  val operation: String,
  val category: String,
  val errorType: String,
  val errorCode: Int?,
  val details: Map<String, String> = emptyMap(),
)

/**
 * @parity /modules/vescape-core/ios/diagnostics/NativeFailureReporter.swift
 * @platform-diff `details` is Android-only: it names the MediaCodec behind a failed decode, and iOS decodes without one.
 */
internal class NativeFailureReporter(private val sink: (NativeFailureReport) -> Unit) {
  private val reported = mutableSetOf<String>()

  fun report(operation: String, category: String, error: Throwable, details: Map<String, String> = emptyMap()) {
    val report = synchronized(this) {
      if (!reported.add(operation)) return
      NativeFailureReport(operation, category, error.javaClass.simpleName, errorCode(error), details)
    }
    sink(report)
  }

  private fun errorCode(error: Throwable): Int? = when (error) {
    is android.system.ErrnoException -> error.errno
    is android.media.MediaCodec.CodecException -> error.errorCode
    else -> null
  }
}

internal object UnexpectedNativeError {
  private val reporter = NativeFailureReporter { report ->
    Sentry.captureMessage("Native operation failed", SentryLevel.ERROR) { scope ->
      scope.fingerprint = listOf("native", report.category, report.operation)
      scope.setTag("native.operation", report.operation)
      scope.setTag("native.category", report.category)
      scope.setExtra("native.error_type", report.errorType)
      report.errorCode?.let { scope.setExtra("native.error_code", it.toString()) }
      report.details.forEach { (key, value) -> scope.setExtra("native.$key", value) }
    }
  }

  fun report(operation: String, category: String, error: Throwable, details: Map<String, String> = emptyMap()) {
    reporter.report(operation, category, error, details)
  }
}
