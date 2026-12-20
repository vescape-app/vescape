package expo.modules.vescapecore

import android.content.Context
import android.os.Handler
import android.os.Looper
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinitionBuilder
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.runtime.FrontendVisibility
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import java.util.concurrent.ConcurrentHashMap

internal const val ERR_TUNE_PROFILE = "ERR_TUNE_PROFILE"

/**
 * @parity /modules/vescape-core/ios/VescapeBridgeSupport.swift `VescapeModuleBase`
 */
abstract class VescapeModuleBase : Module() {
  protected val observedEvents: MutableSet<String> = ConcurrentHashMap.newKeySet()
  protected val mainHandler = Handler(Looper.getMainLooper())
  protected val moduleScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  protected val context: Context
    get() = appContext.reactContext ?: throw IllegalStateException("No React context")

  protected val appCtx: Context
    get() = context.applicationContext

  protected fun shouldEmitToFrontend(name: String): Boolean =
    FrontendVisibility.isActive && observedEvents.contains(name)

  protected fun emitIfObserved(name: String, body: Map<String, Any?>) {
    if (!shouldEmitToFrontend(name)) return
    mainHandler.post {
      if (shouldEmitToFrontend(name)) sendEvent(name, body)
    }
  }

  protected fun ModuleDefinitionBuilder.observeEvents(
    vararg events: String,
    onStart: (String) -> Unit = {},
  ) {
    Events(*events)
    for (event in events) {
      OnStartObserving(event) {
        observedEvents.add(event)
        onStart(event)
      }
      OnStopObserving(event) {
        observedEvents.remove(event)
      }
    }
  }

  protected fun teardownBase() {
    observedEvents.clear()
    moduleScope.cancel()
  }
}

/**
 * @parity /modules/vescape-core/ios/VescapeBridgeSupport.swift `withStorageRead`
 */
internal inline fun <T> withStorageRead(
  operation: String,
  code: String = "APP_STORAGE_READ_FAILED",
  message: String,
  block: () -> T,
): T {
  RecordingStorageFailure.requireAvailable()
  return try {
    block()
  } catch (error: CancellationException) {
    throw error
  } catch (error: CodedException) {
    throw error
  } catch (error: Throwable) {
    RecordingStorageFailure.reportRead(operation, error)
    throw CodedException(code, message, error)
  }
}

/**
 * @parity /modules/vescape-core/ios/VescapeBridgeSupport.swift `withStorageWrite`
 */
internal inline fun <T> withStorageWrite(
  operation: String,
  code: String = "APP_STORAGE_WRITE_FAILED",
  message: String,
  block: () -> T,
): T {
  RecordingStorageFailure.requireAvailable()
  return try {
    block()
  } catch (error: CancellationException) {
    throw error
  } catch (error: CodedException) {
    throw error
  } catch (error: Throwable) {
    RecordingStorageFailure.report(operation, "write_failed", error)
    throw CodedException(code, message, error)
  }
}

/**
 * @parity /modules/vescape-core/ios/VescapeBridgeSupport.swift `withTuneStorageRead`
 */
internal inline fun <T> withTuneStorageRead(
  operation: String,
  block: () -> T,
): T {
  RecordingStorageFailure.requireAvailable()
  return try {
    block()
  } catch (error: CancellationException) {
    throw error
  } catch (error: CodedException) {
    throw error
  } catch (error: Throwable) {
    RecordingStorageFailure.reportRead(operation, error)
    throw CodedException(ERR_TUNE_PROFILE, error.message ?: "Tune Profile operation failed", error)
  }
}

/**
 * @parity /modules/vescape-core/ios/VescapeBridgeSupport.swift `withTuneStorageWrite`
 */
internal inline fun <T> withTuneStorageWrite(
  operation: String,
  block: () -> T,
): T {
  RecordingStorageFailure.requireAvailable()
  return try {
    block()
  } catch (error: CancellationException) {
    throw error
  } catch (error: CodedException) {
    throw error
  } catch (error: Throwable) {
    if (error !is IllegalArgumentException && error !is IllegalStateException) {
      RecordingStorageFailure.report(operation, "write_failed", error)
    }
    throw CodedException(ERR_TUNE_PROFILE, error.message ?: "Tune Profile operation failed", error)
  }
}
