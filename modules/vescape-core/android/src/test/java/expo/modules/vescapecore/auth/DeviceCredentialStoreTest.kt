package expo.modules.vescapecore.auth

import android.security.keystore.KeyPermanentlyInvalidatedException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.security.ProviderException
import javax.crypto.AEADBadTagException
import javax.crypto.BadPaddingException

class DeviceCredentialStoreTest {
  private class MemoryPersistence(
    var encoded: String? = null,
    var storedState: String? = null,
  ) : CredentialPersistence {
    var failuresRemaining = 0
    override fun credential() = encoded
    override fun state() = storedState
    override fun replace(credential: String?, state: String): Boolean {
      encoded = credential
      storedState = state
      return failuresRemaining-- <= 0
    }
  }

  private val codec = CredentialCodec { value, _ -> value }
  private val silentReport: (String, String, Throwable) -> Unit = { _, _, _ -> }
  private val old = DeviceCredential("https://old.example", "old-token", "old-account", null)

  @Test fun `missing credential is quiet`() {
    assertNull(DeviceCredentialStore(MemoryPersistence(), codec, silentReport).read())
  }

  @Test fun `malformed json credential self-heals to unavailable and notifies listeners`() {
    val reported = mutableListOf<String>()
    var notified = 0
    val remove = DeviceCredentialStore.addChangeListener { notified += 1 }
    try {
      val persistence = MemoryPersistence("not-json", DeviceCredentialState.READY.slug)
      val store = DeviceCredentialStore(persistence, codec) { op, _, _ -> reported += op }

      assertNull(store.read())
      assertNull(persistence.encoded)
      assertEquals(DeviceCredentialState.UNAVAILABLE.slug, persistence.storedState)
      assertEquals(listOf("device_credential_discard"), reported)
      assertEquals(1, notified)
    } finally {
      remove()
    }
  }

  @Test fun `bad padding and bad gcm tag clear stored credential to unavailable`() {
    for (error in listOf(AEADBadTagException("tag mismatch"), BadPaddingException("corrupt"), KeyPermanentlyInvalidatedException())) {
      val reported = mutableListOf<String>()
      val persistence = MemoryPersistence("ciphertext", DeviceCredentialState.READY.slug)
      val failingCodec = CredentialCodec { _, encrypt ->
        if (!encrypt) throw error else "enc"
      }
      val store = DeviceCredentialStore(persistence, failingCodec) { op, _, _ -> reported += op }

      assertNull(store.read())
      assertNull(persistence.encoded)
      assertEquals(DeviceCredentialState.UNAVAILABLE.slug, persistence.storedState)
      assertEquals(listOf("device_credential_discard"), reported)
    }
  }

  @Test fun `permanent failure reached through updateExpiry self-heals and notifies listeners`() {
    val reported = mutableListOf<String>()
    var notified = 0
    val remove = DeviceCredentialStore.addChangeListener { notified += 1 }
    try {
      val persistence = MemoryPersistence("not-json", DeviceCredentialState.READY.slug)
      val store = DeviceCredentialStore(persistence, codec) { op, _, _ -> reported += op }

      store.updateExpiry("2030-01-01T00:00:00Z")
      assertNull(persistence.encoded)
      assertEquals(DeviceCredentialState.UNAVAILABLE.slug, persistence.storedState)
      assertEquals(listOf("device_credential_discard"), reported)
      assertEquals(1, notified)
    } finally {
      remove()
    }
  }

  @Test fun `transient keystore failure throws on read and preserves bytes while readOrNull returns null`() {
    val reported = mutableListOf<String>()
    val persistence = MemoryPersistence("ciphertext", DeviceCredentialState.READY.slug)
    val transientCodec = CredentialCodec { _, encrypt ->
      if (!encrypt) throw ProviderException("keystore busy") else "enc"
    }
    val store = DeviceCredentialStore(persistence, transientCodec) { op, _, _ -> reported += op }

    assertThrows(ProviderException::class.java) { store.read() }
    assertEquals("ciphertext", persistence.encoded)
    assertEquals(DeviceCredentialState.READY.slug, persistence.storedState)
    assertNull(store.readOrNull("rider_stats_credential_read", "monthly_stats"))
    assertEquals("ciphertext", persistence.encoded)
    assertEquals(listOf("rider_stats_credential_read"), reported)
  }

  @Test fun `failed clear during permanent read failure still returns null`() {
    val reported = mutableListOf<String>()
    val persistence = MemoryPersistence("not-json", DeviceCredentialState.READY.slug).apply {
      failuresRemaining = 1
    }
    val store = DeviceCredentialStore(persistence, codec) { op, _, _ -> reported += op }

    assertNull(store.read())
    assertEquals(listOf("device_credential_discard", "device_credential_clear"), reported)
  }

  @Test fun `throwing change listener does not break write or other listeners`() {
    var secondCalled = 0
    val removeFirst = DeviceCredentialStore.addChangeListener { throw IllegalStateException("boom") }
    val removeSecond = DeviceCredentialStore.addChangeListener { secondCalled += 1 }
    try {
      val store = DeviceCredentialStore(MemoryPersistence(), codec, silentReport)
      store.write(old)
      assertEquals(1, secondCalled)
    } finally {
      removeFirst()
      removeSecond()
    }
  }

  @Test fun `failed write restores the previous credential and state`() {
    val persistence = MemoryPersistence()
    val store = DeviceCredentialStore(persistence, codec)
    store.write(old)
    persistence.failuresRemaining = 1

    assertThrows(IOException::class.java) {
      store.write(DeviceCredential("https://new.example", "new-token", "new-account", null))
    }

    assertEquals(old, store.read())
    assertEquals(old, DeviceCredentialStore(persistence, codec).read())
    assertEquals(DeviceCredentialState.READY, store.state(store.read(), old.serverUrl))
  }

  @Test fun `failed delete restores credential and ready state`() {
    val persistence = MemoryPersistence()
    val store = DeviceCredentialStore(persistence, codec)
    store.write(old)
    persistence.failuresRemaining = 1

    assertThrows(IOException::class.java) { store.reject() }

    assertEquals(old, store.read())
    assertEquals(DeviceCredentialState.READY, store.state(store.read(), old.serverUrl))
  }

  @Test fun `failed expiry update preserves old credential`() {
    val persistence = MemoryPersistence()
    val store = DeviceCredentialStore(persistence, codec)
    store.write(old)
    persistence.failuresRemaining = 1

    assertThrows(IOException::class.java) { store.updateExpiry("tomorrow") }
    assertEquals(old, store.read())
  }

  @Test fun `failed rollback is retained beside the primary commit failure`() {
    val persistence = MemoryPersistence()
    val store = DeviceCredentialStore(persistence, codec)
    store.write(old)
    persistence.failuresRemaining = 2

    val error = assertThrows(CredentialRollbackException::class.java) { store.clear() }
    assertTrue(error.cause?.message!!.contains("clear"))
  }

  @Test fun `a credential from another server is not ready`() {
    val store = DeviceCredentialStore(MemoryPersistence(), codec)
    store.write(old)

    assertEquals(DeviceCredentialState.UNAVAILABLE, store.state(store.read(), "https://new.example"))
    assertEquals(DeviceCredentialState.READY, store.state(store.read(), "https://old.example/"))
  }

  @Test fun `repeated reads reuse cached credential until persistence changes`() {
    var decryptCalls = 0
    val countingCodec = CredentialCodec { value, encrypt ->
      if (!encrypt) decryptCalls += 1
      value
    }
    val persistence = MemoryPersistence()
    val store = DeviceCredentialStore(persistence, countingCodec)
    store.write(old)

    assertEquals(old, store.read())
    assertEquals(old, store.read())
    assertEquals(1, decryptCalls)

    val updated = old.copy(accountId = "new-account")
    DeviceCredentialStore(persistence, codec).write(updated)
    assertEquals(updated, store.read())
    assertEquals(2, decryptCalls)

    DeviceCredentialStore(persistence, codec).clear()
    assertNull(store.read())
  }
}
