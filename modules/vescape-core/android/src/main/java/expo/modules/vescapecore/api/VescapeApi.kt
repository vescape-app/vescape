package expo.modules.vescapecore.api

import android.content.Context
import expo.modules.vescapecore.appstatus.AppStatusCoordinator
import expo.modules.vescapecore.auth.DeviceCredential
import expo.modules.vescapecore.auth.DeviceCredentialStore
import expo.modules.vescapecore.diagnostics.UnexpectedNativeError
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/**
 * @parity /modules/vescape-core/ios/api/VescapeApi.swift
 */
class VescapeApi(
  baseUrl: String,
  private val appVersion: String,
  private val credentialProvider: () -> DeviceCredential? = { null },
  private val onUnauthorized: () -> Unit = {},
  private val transport: ApiTransport = OkHttpApiTransport,
  private val retryDelayMillis: Long = RETRY_DELAY_MILLIS,
) {
  private val baseUrl = baseUrl.trimEnd('/')

  suspend fun <T> request(
    method: HttpMethod,
    path: String,
    query: Map<String, String> = emptyMap(),
    body: JSONObject? = null,
    auth: AuthMode = AuthMode.Required,
    parse: (String) -> T,
  ): ApiResult<T> = withContext(Dispatchers.IO) {
    val token = try {
      token(auth) ?: return@withContext ApiResult.Unauthorized
    } catch (error: Exception) {
      currentCoroutineContext().ensureActive()
      if (error is CancellationException) throw error
      UnexpectedNativeError.report("device_credential_read", "secure_store_read", error)
      return@withContext ApiResult.Unavailable("Device credential is unavailable")
    }
    val request = ApiRequest(
      method = method,
      url = url(path, query),
      headers = headers(token.ifEmpty { null }, body != null),
      body = body?.toString(),
    )
    send(request, rejectsStoredCredential = auth == AuthMode.Required && token.isNotEmpty(), parse = parse)
  }

  suspend fun exchange(
    method: HttpMethod,
    path: String,
    body: String? = null,
    auth: AuthMode = AuthMode.Required,
    query: Map<String, String> = emptyMap(),
    headers: Map<String, String> = emptyMap(),
  ): ApiResponse? = withContext(Dispatchers.IO) {
    val token = try {
      token(auth) ?: return@withContext ApiResponse(401, "")
    } catch (error: Exception) {
      currentCoroutineContext().ensureActive()
      if (error is CancellationException) throw error
      UnexpectedNativeError.report("device_credential_read", "secure_store_read", error)
      return@withContext null
    }
    val request = ApiRequest(
      method = method,
      url = url(path, query),
      headers = headers(token.ifEmpty { null }, body != null) + headers,
      body = body,
    )
    val response = try {
      transport.execute(request)
    } catch (e: Exception) {
      currentCoroutineContext().ensureActive()
      if (e is CancellationException) throw e
      return@withContext null
    }
    currentCoroutineContext().ensureActive()
    if (response.status == 401 && auth == AuthMode.Required && token.isNotEmpty()) {
      try { onUnauthorized() }
      catch (error: Exception) {
        if (error is CancellationException) throw error
        UnexpectedNativeError.report("device_credential_reject", "secure_store_delete", error)
        return@withContext null
      }
    }
    response
  }

  private fun token(auth: AuthMode): String? = when (auth) {
    is AuthMode.Bearer -> auth.token
    AuthMode.Optional -> storedToken() ?: ""
    AuthMode.Required -> storedToken()
  }

  private fun storedToken(): String? = credentialProvider()
    ?.takeIf { it.serverUrl.trimEnd('/') == baseUrl }
    ?.token

  private fun headers(token: String?, hasBody: Boolean): Map<String, String> = buildMap {
    put(AppStatusCoordinator.APP_VERSION_HEADER, appVersion)
    if (hasBody) put("Content-Type", JSON_CONTENT_TYPE)
    if (token != null) put("Authorization", "Bearer $token")
  }

  private fun url(path: String, query: Map<String, String>): String {
    val suffix = query.entries.joinToString("&") { (key, value) ->
      "${encode(key)}=${encode(value)}"
    }
    return baseUrl + path + if (suffix.isEmpty()) "" else "?$suffix"
  }

  private suspend fun <T> send(
    request: ApiRequest,
    rejectsStoredCredential: Boolean,
    parse: (String) -> T,
  ): ApiResult<T> {
    var retried = false
    while (true) {
      val response = try {
        transport.execute(request)
      } catch (e: Exception) {
        currentCoroutineContext().ensureActive()
        if (e is CancellationException) throw e
        if (canRetry(request, retried)) {
          retried = true
          delay(retryDelayMillis)
          continue
        }
        return ApiResult.Unavailable(e.message ?: e.javaClass.simpleName)
      }
      currentCoroutineContext().ensureActive()

      if (response.status >= 500) {
        if (canRetry(request, retried)) {
          retried = true
          delay(retryDelayMillis)
          continue
        }
        return ApiResult.Unavailable("Server error (${response.status})", response.status)
      }

      return outcome(response, rejectsStoredCredential, parse)
    }
  }

  private fun canRetry(request: ApiRequest, retried: Boolean) = request.method.idempotent && !retried

  private fun <T> outcome(
    response: ApiResponse,
    rejectsStoredCredential: Boolean,
    parse: (String) -> T,
  ): ApiResult<T> {
    return when {
    response.status == 401 -> {
      if (rejectsStoredCredential) {
        try { onUnauthorized() }
        catch (error: Exception) {
          if (error is CancellationException) throw error
          UnexpectedNativeError.report("device_credential_reject", "secure_store_delete", error)
          return ApiResult.Unavailable("Device credential could not be rejected")
        }
      }
      ApiResult.Unauthorized
    }
    response.status == 403 -> ApiResult.Forbidden
    response.status == 404 -> ApiResult.NotFound
    response.status !in 200..299 ->
      ApiResult.Invalid(errorSlug(response.body), response.status, response.headers)
    else -> try {
      ApiResult.Ok(parse(response.body))
    } catch (e: Exception) {
      if (e is CancellationException) throw e
      ApiResult.Malformed(e.message ?: e.javaClass.simpleName)
    }
    }
  }

  private fun errorSlug(body: String): String = try {
    JSONObject(body).optString("error").ifEmpty { INVALID_REQUEST }
  } catch (_: Exception) {
    INVALID_REQUEST
  }

  private fun encode(value: String): String = URLEncoder.encode(value, Charsets.UTF_8.name())

  companion object {
    private const val INVALID_REQUEST = "invalid-request"
    private const val JSON_CONTENT_TYPE = "application/json"
    private const val RETRY_DELAY_MILLIS = 300L

    const val DEFAULT_TIMEOUT_SECONDS = 10L

    fun forOrigin(context: Context, serverUrl: String, timeoutSeconds: Long = DEFAULT_TIMEOUT_SECONDS): VescapeApi {
      val app = context.applicationContext
      val store = DeviceCredentialStore(app)
      return VescapeApi(
        baseUrl = serverUrl.trimEnd('/'),
        appVersion = AppStatusCoordinator.get(app).appVersion,
        credentialProvider = { store.read() },
        onUnauthorized = {
          store.reject()
          AppStatusCoordinator.get(app).refresh()
        },
        transport = OkHttpApiTransport.withTimeout(timeoutSeconds),
      )
    }
  }
}

/**
 * @parity /modules/vescape-core/ios/api/VescapeApi.swift `UrlSessionApiTransport`
 */
object OkHttpApiTransport : ApiTransport {
  private val baseClient = OkHttpClient.Builder().callTimeout(VescapeApi.DEFAULT_TIMEOUT_SECONDS, TimeUnit.SECONDS).build()
  private val jsonMediaType = "application/json".toMediaType()
  private val clientsByTimeout = java.util.concurrent.ConcurrentHashMap<Long, OkHttpClient>()

  fun withTimeout(timeoutSeconds: Long): ApiTransport =
    if (timeoutSeconds == VescapeApi.DEFAULT_TIMEOUT_SECONDS) this else TimedOkHttpApiTransport(timeoutSeconds)

  override fun execute(request: ApiRequest): ApiResponse = executeWith(baseClient, request)

  internal fun execute(request: ApiRequest, timeoutSeconds: Long): ApiResponse {
    val client = clientsByTimeout.computeIfAbsent(timeoutSeconds) { seconds ->
      baseClient.newBuilder().callTimeout(seconds, TimeUnit.SECONDS).build()
    }
    return executeWith(client, request)
  }

  private fun executeWith(client: OkHttpClient, request: ApiRequest): ApiResponse {
    val builder = Request.Builder().url(request.url)
    request.headers.forEach { (name, value) -> builder.header(name, value) }
    val body = when {
      request.body != null -> request.body.toRequestBody(jsonMediaType)
      request.method == HttpMethod.GET || request.method == HttpMethod.DELETE -> null
      else -> "".toRequestBody(jsonMediaType)
    }
    builder.method(request.method.name, body)
    return client.newCall(builder.build()).execute().use { response ->
      val headers = buildMap {
        for (i in 0 until response.headers.size) {
          put(response.headers.name(i).lowercase(), response.headers.value(i))
        }
      }
      ApiResponse(response.code, response.body?.string().orEmpty(), headers)
    }
  }

  private class TimedOkHttpApiTransport(private val timeoutSeconds: Long) : ApiTransport {
    override fun execute(request: ApiRequest): ApiResponse = OkHttpApiTransport.execute(request, timeoutSeconds)
  }
}
