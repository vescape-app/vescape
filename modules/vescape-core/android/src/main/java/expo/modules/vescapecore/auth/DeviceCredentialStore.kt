package expo.modules.vescapecore.auth

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import expo.modules.vescapecore.diagnostics.UnexpectedNativeError
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.security.KeyStore
import java.security.UnrecoverableKeyException
import javax.crypto.BadPaddingException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

data class DeviceCredential(
  val serverUrl: String,
  val token: String,
  val accountId: String,
  val expiresAt: String?,
)

enum class DeviceCredentialState(val slug: String) {
  UNAVAILABLE("unavailable"),
  READY("ready"),
  REJECTED("rejected"),
}

/**
 * @parity /modules/vescape-core/ios/auth/DeviceCredentialStore.swift
 * @platform-diff Android hardware Keystore keys can be lost or mismatched against restored
 * SharedPreferences, so Android self-heals permanent decrypt/parse failures to `UNAVAILABLE` while
 * iOS `read()` throws on decode errors.
 */
internal interface CredentialPersistence {
  fun credential(): String?
  fun state(): String?
  fun replace(credential: String?, state: String): Boolean
}

internal fun interface CredentialCodec {
  fun transform(value: String, encrypt: Boolean): String
}

internal class CredentialRollbackException(cause: IOException) :
  IOException("Could not restore device credential after failed commit", cause)

class DeviceCredentialStore internal constructor(
  private val persistence: CredentialPersistence,
  private val codec: CredentialCodec,
  private val reportFailure: (String, String, Throwable) -> Unit = { operation, category, error ->
    UnexpectedNativeError.report(operation, category, error)
  },
) {
  constructor(context: Context) : this(
    SharedPreferencesCredentialPersistence(
      context.applicationContext.getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE),
    ),
    AndroidCredentialCodec(),
  )

  private var cachedEncoded: String? = null
  private var cachedCredential: DeviceCredential? = null

  fun read(): DeviceCredential? {
    val (result, cleared) = synchronized(STORAGE_LOCK) { readLocked() }
    if (cleared) notifyChanged()
    return result
  }

  private fun readLocked(): Pair<DeviceCredential?, Boolean> {
    val encoded = persistence.credential() ?: run {
      cachedEncoded = null
      cachedCredential = null
      return null to false
    }
    if (encoded == cachedEncoded) return cachedCredential to false
    return try {
      val json = JSONObject(codec.transform(encoded, false))
      val parsed = DeviceCredential(
        serverUrl = json.getString("serverUrl"),
        token = json.getString("token"),
        accountId = json.getString("accountId"),
        expiresAt = json.optString("expiresAt").ifEmpty { null },
      )
      cachedEncoded = encoded
      cachedCredential = parsed
      parsed to false
    } catch (error: Exception) {
      if (!isPermanentReadFailure(error)) throw error
      reportFailure("device_credential_discard", "secure_store_read", error)
      cachedEncoded = null
      cachedCredential = null
      val cleared = try {
        replaceLocked(null, DeviceCredentialState.UNAVAILABLE, "clear")
        true
      } catch (clearError: Exception) {
        reportFailure("device_credential_clear", "secure_store_delete", clearError)
        false
      }
      null to cleared
    }
  }

  fun readOrNull(
    operation: String = "device_credential_read",
    category: String = "secure_store_read",
  ): DeviceCredential? = try {
    read()
  } catch (error: Exception) {
    reportFailure(operation, category, error)
    null
  }

  fun write(credential: DeviceCredential) {
    synchronized(STORAGE_LOCK) {
      replaceLocked(encode(credential), DeviceCredentialState.READY, "store")
    }
    notifyChanged()
  }

  fun updateExpiry(expiresAt: String) {
    val changed = synchronized(STORAGE_LOCK) {
      val (current, cleared) = readLocked()
      if (current == null) return@synchronized cleared
      replaceLocked(encode(current.copy(expiresAt = expiresAt)), DeviceCredentialState.READY, "store")
      true
    }
    if (changed) notifyChanged()
  }

  /**
   * @parity /modules/vescape-core/ios/auth/DeviceCredentialStore.swift `updateExpiry(_:ifToken:)`
   */
  fun updateExpiryIfToken(expectedToken: String, expiresAt: String): Boolean {
    var updated = false
    val changed = synchronized(STORAGE_LOCK) {
      val (current, cleared) = readLocked()
      if (current == null || current.token != expectedToken) return@synchronized cleared
      replaceLocked(encode(current.copy(expiresAt = expiresAt)), DeviceCredentialState.READY, "store")
      updated = true
      true
    }
    if (changed) notifyChanged()
    return updated
  }

  private fun encode(credential: DeviceCredential): String {
    val json = JSONObject()
      .put("serverUrl", credential.serverUrl.trimEnd('/'))
      .put("token", credential.token)
      .put("accountId", credential.accountId)
      .put("expiresAt", credential.expiresAt ?: "")
    return codec.transform(json.toString(), true)
  }

  fun reject() {
    synchronized(STORAGE_LOCK) {
      replaceLocked(null, DeviceCredentialState.REJECTED, "reject")
    }
    notifyChanged()
  }

  /**
   * @parity /modules/vescape-core/ios/auth/DeviceCredentialStore.swift `reject(ifToken:)`
   */
  fun rejectIfToken(expectedToken: String): Boolean {
    var rejected = false
    val changed = synchronized(STORAGE_LOCK) {
      val (current, cleared) = readLocked()
      if (current == null || current.token != expectedToken) return@synchronized cleared
      replaceLocked(null, DeviceCredentialState.REJECTED, "reject")
      rejected = true
      true
    }
    if (changed) notifyChanged()
    return rejected
  }

  fun clear() {
    synchronized(STORAGE_LOCK) {
      replaceLocked(null, DeviceCredentialState.UNAVAILABLE, "clear")
    }
    notifyChanged()
  }

  fun state(credential: DeviceCredential?, serverUrl: String): DeviceCredentialState = synchronized(STORAGE_LOCK) {
    if (credential?.serverUrl?.trimEnd('/') == serverUrl.trimEnd('/')) DeviceCredentialState.READY
    else DeviceCredentialState.entries.firstOrNull {
      it.slug == persistence.state()
    }?.takeIf { it != DeviceCredentialState.READY } ?: DeviceCredentialState.UNAVAILABLE
  }

  private fun replaceLocked(encoded: String?, state: DeviceCredentialState, operation: String) {
    val oldCredential = persistence.credential()
    val oldState = persistence.state() ?: DeviceCredentialState.UNAVAILABLE.slug
    if (persistence.replace(encoded, state.slug)) {
      return
    }
    val primary = IOException("Could not $operation device credential")
    if (!persistence.replace(oldCredential, oldState)) {
      throw CredentialRollbackException(primary)
    }
    throw primary
  }

  private fun isPermanentReadFailure(error: Throwable): Boolean = when (error) {
    is BadPaddingException,
    is KeyPermanentlyInvalidatedException,
    is IllegalArgumentException,
    is JSONException -> true
    else -> false
  }

  companion object {
    private val listeners = java.util.concurrent.CopyOnWriteArraySet<() -> Unit>()

    /**
     * @parity /modules/vescape-core/ios/auth/DeviceCredentialStore.swift `addChangeListener`
     */
    fun addChangeListener(listener: () -> Unit): () -> Unit {
      listeners += listener
      return { listeners -= listener }
    }

    private fun notifyChanged() {
      listeners.forEach { listener ->
        try { listener() }
        catch (error: Exception) {
          UnexpectedNativeError.report("device_credential_listener", "secure_store_listener", error)
        }
      }
    }

    internal const val PREFERENCES = "vescape_device_auth"
    internal const val CREDENTIAL = "credential"
    internal const val STATE = "state"
    private val STORAGE_LOCK = Any()
  }
}

private class SharedPreferencesCredentialPersistence(
  private val preferences: SharedPreferences,
) : CredentialPersistence {
  override fun credential(): String? = preferences.getString(DeviceCredentialStore.CREDENTIAL, null)
  override fun state(): String? = preferences.getString(DeviceCredentialStore.STATE, null)
  override fun replace(credential: String?, state: String): Boolean = preferences.edit().run {
    if (credential == null) remove(DeviceCredentialStore.CREDENTIAL)
    else putString(DeviceCredentialStore.CREDENTIAL, credential)
    putString(DeviceCredentialStore.STATE, state)
    commit()
  }
}

private class AndroidCredentialCodec : CredentialCodec {
  override fun transform(value: String, encrypt: Boolean): String {
    if (encrypt) {
      val cipher = Cipher.getInstance(TRANSFORMATION)
      initCipher(cipher, Cipher.ENCRYPT_MODE, null)
      val packed = cipher.iv + cipher.doFinal(value.toByteArray(Charsets.UTF_8))
      return Base64.encodeToString(packed, Base64.NO_WRAP)
    }
    val packed = Base64.decode(value, Base64.NO_WRAP)
    require(packed.size >= IV_BYTES + TAG_BITS / 8) { "Stored credential is truncated" }
    val cipher = Cipher.getInstance(TRANSFORMATION)
    initCipher(cipher, Cipher.DECRYPT_MODE, GCMParameterSpec(TAG_BITS, packed.copyOfRange(0, IV_BYTES)))
    return String(cipher.doFinal(packed.copyOfRange(IV_BYTES, packed.size)), Charsets.UTF_8)
  }

  private fun initCipher(cipher: Cipher, mode: Int, spec: GCMParameterSpec?) {
    try {
      if (spec == null) cipher.init(mode, key()) else cipher.init(mode, key(), spec)
    } catch (error: KeyPermanentlyInvalidatedException) {
      deleteKey()
      if (mode == Cipher.ENCRYPT_MODE) {
        cipher.init(mode, key())
      } else {
        throw error
      }
    }
  }

  private fun key(): SecretKey {
    val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    val existing = try {
      keyStore.getKey(KEY_ALIAS, null) as? SecretKey
    } catch (_: UnrecoverableKeyException) {
      deleteKey(keyStore)
      null
    }
    if (existing != null) return existing
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
      init(
        KeyGenParameterSpec.Builder(
          KEY_ALIAS,
          KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
          .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
          .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
          .build(),
      )
      generateKey()
    }
  }

  private fun deleteKey(
    keyStore: KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) },
  ) {
    if (keyStore.containsAlias(KEY_ALIAS)) {
      keyStore.deleteEntry(KEY_ALIAS)
    }
  }

  companion object {
    private const val KEY_ALIAS = "vescape_device_auth_key"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128
  }
}
