package expo.modules.vescapecore.location

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import androidx.annotation.WorkerThread
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import expo.modules.vescapecore.diagnostics.UnexpectedNativeError
import expo.modules.vescapecore.service.BoardSessionHost
import java.io.IOException
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.Callback
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import org.json.JSONObject

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinator.swift `LegalPolicyResponse`
 */
internal data class LegalPolicyResponse(val status: Int, val etag: String?, val body: String?)

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinator.swift `LegalPolicyTransport`
 */
internal fun interface LegalPolicyTransport {
  fun fetch(url: String, etag: String?, onResult: (LegalPolicyResponse?) -> Unit)
}

internal class OkHttpLegalPolicyTransport(private val handler: Handler) : LegalPolicyTransport {
  private val client = OkHttpClient.Builder()
    .callTimeout(CALL_TIMEOUT_SECONDS, TimeUnit.SECONDS)
    .build()

  override fun fetch(url: String, etag: String?, onResult: (LegalPolicyResponse?) -> Unit) {
    val request = try {
      Request.Builder()
        .url(url)
        .apply { if (etag != null) header("If-None-Match", etag) }
        .build()
    } catch (_: IllegalArgumentException) {
      handler.post { onResult(null) }
      return
    }
    client.newCall(request).enqueue(object : Callback {
      @WorkerThread
      override fun onFailure(call: Call, e: IOException) {
        handler.post { onResult(null) }
      }

      @WorkerThread
      override fun onResponse(call: Call, response: Response) {
        val result = try {
          response.use { LegalPolicyResponse(it.code, it.header("ETag"), it.body?.string()) }
        } catch (_: IOException) {
          null
        }
        handler.post { onResult(result) }
      }
    })
  }

  private companion object {
    const val CALL_TIMEOUT_SECONDS = 10L
  }
}

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinator.swift `LegalPolicyPersistence`
 */
internal interface LegalPolicyPersistence {
  fun read(): String?
  fun write(record: String)
}

private class SharedPreferencesLegalPolicyPersistence(context: Context) : LegalPolicyPersistence {
  private val preferences = context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)

  override fun read(): String? = preferences.getString(DOWNLOAD_KEY, null)

  override fun write(record: String) {
    preferences.edit().putString(DOWNLOAD_KEY, record).apply()
  }

  private companion object {
    const val PREFERENCES = "vescape_legal_policies"
    const val DOWNLOAD_KEY = "download"
  }
}

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinator.swift `LegalPolicyDownload`
 */
private data class LegalPolicyDownload(val etag: String?, val document: LegalPolicyDocument) {
  companion object {
    fun encode(etag: String?, body: String): String =
      JSONObject().apply {
        put("etag", etag ?: JSONObject.NULL)
        put("body", body)
      }.toString()

    fun decode(record: String): LegalPolicyDownload? = try {
      val root = JSONObject(record)
      LegalPolicyDocument.parse(root.getString("body"))
        ?.let { LegalPolicyDownload(root.opt("etag") as? String, it) }
    } catch (_: Exception) {
      null
    }
  }
}

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinator.swift `LegalPolicyCoordinator`
 */
@MainThread
internal class LegalPolicyCoordinator internal constructor(
  private val baseUrl: String,
  private val transport: LegalPolicyTransport,
  private val persistence: LegalPolicyPersistence,
  private val nowMs: () -> Long,
  bundled: LegalPolicyDocument,
) {
  private var etag: String?

  @get:AnyThread
  @Volatile
  var current: LegalPolicyDocument
    private set

  private val listeners = CopyOnWriteArrayList<(LegalPolicyDocument) -> Unit>()
  private var refreshing = false
  private var answeredAtMs: Long? = null

  init {
    val download = persistence.read()
      ?.let(LegalPolicyDownload::decode)
      ?.takeIf { it.document.revision >= bundled.revision }
    etag = download?.etag
    current = download?.document ?: bundled
  }

  fun addChangeListener(listener: (LegalPolicyDocument) -> Unit): () -> Unit {
    listeners.add(listener)
    return { listeners.remove(listener) }
  }

  fun refresh() {
    if (refreshing) return
    if (answeredAtMs?.let { nowMs() - it < REFRESH_INTERVAL_MS } == true) return
    refreshing = true
    transport.fetch("$baseUrl$LEGAL_POLICIES_PATH", etag, ::onFetched)
  }

  private fun onFetched(response: LegalPolicyResponse?) {
    refreshing = false
    if (response == null) return
    answeredAtMs = nowMs()
    if (response.status != HTTP_OK) return
    val body = response.body ?: return
    val document = LegalPolicyDocument.parse(body) ?: return
    if (document.revision < current.revision) return
    persistence.write(LegalPolicyDownload.encode(response.etag, body))
    etag = response.etag
    if (document == current) return
    current = document
    listeners.forEach { it(document) }
  }

  companion object {
    /**
     * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinator.swift `legalPoliciesPath`
     */
    const val LEGAL_POLICIES_PATH = "/legal-policies"

    /**
     * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinator.swift `refreshIntervalMs`
     */
    const val REFRESH_INTERVAL_MS = 5 * 60 * 1000L

    private const val HTTP_OK = 200
    private const val BUNDLED_ASSET = "data/legal-policies.json"

    @Volatile
    private var instance: LegalPolicyCoordinator? = null

    @AnyThread
    fun get(context: Context): LegalPolicyCoordinator =
      instance ?: synchronized(this) {
        instance ?: run {
          val app = context.applicationContext
          LegalPolicyCoordinator(
            baseUrl = AppStatusCoordinator.serverBaseUrl(app),
            transport = OkHttpLegalPolicyTransport(Handler(Looper.getMainLooper())),
            persistence = SharedPreferencesLegalPolicyPersistence(app),
            nowMs = SystemClock::elapsedRealtime,
            bundled = bundledDocument(app),
          ).also {
            it.addChangeListener { BoardSessionHost.reloadAlertRules(app) }
            instance = it
          }
        }
      }

    private fun bundledDocument(context: Context): LegalPolicyDocument = try {
      val body = context.assets.open(BUNDLED_ASSET).bufferedReader().use { it.readText() }
      LegalPolicyDocument.parse(body) ?: error("Bundled Legal Policy document is invalid")
    } catch (error: Exception) {
      UnexpectedNativeError.report("legal_policy_catalog_load", "bundled_asset", error)
      LegalPolicyDocument.EMPTY
    }
  }
}
