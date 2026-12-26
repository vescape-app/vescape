package expo.modules.vescapecore.location

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.annotation.AnyThread
import androidx.annotation.MainThread
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import expo.modules.vescapecore.appstatus.OkHttpAppStatusTransport
import expo.modules.vescapecore.service.BoardSessionHost
import java.util.concurrent.CopyOnWriteArrayList

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinator.swift `LegalPolicyCoordinator`
 */
@MainThread
internal class LegalPolicyCoordinator internal constructor(
  stored: String?,
  private val store: (String) -> Unit,
  private val download: (onResult: (String?) -> Unit) -> Unit,
) {
  @get:AnyThread
  @Volatile
  var current: LegalPolicyDocument = stored?.let(LegalPolicyDocument::parse) ?: LegalPolicyDocument.EMPTY
    private set

  private val listeners = CopyOnWriteArrayList<(LegalPolicyDocument) -> Unit>()
  private var downloading = false

  fun addChangeListener(listener: (LegalPolicyDocument) -> Unit): () -> Unit {
    listeners.add(listener)
    return { listeners.remove(listener) }
  }

  fun onPublishedVersion(version: String?) {
    if (version == null || version == current.version || downloading) return
    downloading = true
    download(::onDownloaded)
  }

  private fun onDownloaded(json: String?) {
    downloading = false
    val document = json?.let(LegalPolicyDocument::parse) ?: return
    if (document == current) return
    store(document.json)
    current = document
    listeners.forEach { it(document) }
  }

  companion object {
    /**
     * @parity /modules/vescape-core/ios/location/LegalPolicyCoordinator.swift `legalPoliciesPath`
     */
    private const val LEGAL_POLICIES_PATH = "/legal-policies"
    private const val PREFERENCES = "vescape_legal_policies"
    private const val JSON_KEY = "json"

    @Volatile
    private var instance: LegalPolicyCoordinator? = null

    @AnyThread
    fun get(context: Context): LegalPolicyCoordinator =
      instance ?: synchronized(this) {
        instance ?: create(context.applicationContext).also { instance = it }
      }

    private fun create(app: Context): LegalPolicyCoordinator {
      val preferences = app.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE)
      val transport = OkHttpAppStatusTransport(Handler(Looper.getMainLooper()))
      val appStatus = AppStatusCoordinator.get(app)
      val url = "${AppStatusCoordinator.serverBaseUrl(app)}$LEGAL_POLICIES_PATH"
      val coordinator = LegalPolicyCoordinator(
        stored = preferences.getString(JSON_KEY, null),
        store = { preferences.edit().putString(JSON_KEY, it).apply() },
        download = { onResult -> transport.fetch(url, appStatus.appVersion, null, onResult) },
      )
      coordinator.addChangeListener { BoardSessionHost.reloadAlertRules(app) }
      appStatus.addChangeListener { coordinator.onPublishedVersion(it?.legalPoliciesVersion) }
      return coordinator
    }
  }
}
