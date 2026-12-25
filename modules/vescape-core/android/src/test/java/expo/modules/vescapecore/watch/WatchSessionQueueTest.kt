package expo.modules.vescapecore.watch

import android.os.Looper
import app.vescape.core.standalone.YIELD_RESEND_MS
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class WatchSessionQueueTest {
  private val scope = CoroutineScope(Dispatchers.IO)
  private val queue = WatchSessionQueue(scope)
  private val stall = CountDownLatch(1)

  @After
  fun tearDown() {
    stall.countDown()
    scope.cancel()
  }

  @Test
  fun `a stalled read of the stored status delays no message`() {
    val reading = CountDownLatch(1)
    val sent = CountDownLatch(1)
    queue.read {
      reading.countDown()
      stall.await()
    }
    assertTrue(reading.await(5, TimeUnit.SECONDS))

    queue.send(onNotSent = {}) {
      sent.countDown()
      WearSend.SENT
    }

    assertTrue(sent.await(5, TimeUnit.SECONDS))
  }

  @Test
  fun `messages keep their order and only a refused one counts as not sent`() {
    val order = Collections.synchronizedList(ArrayList<Int>())
    val notSent = ArrayList<Int>()
    val done = CountDownLatch(1)
    listOf(WearSend.TIMED_OUT, WearSend.NOT_SENT, WearSend.SENT).forEachIndexed { index, result ->
      queue.send(onNotSent = { notSent += index }) {
        if (index == 0) Thread.sleep(50)
        order += index
        result
      }
    }
    queue.send(onNotSent = {}) {
      done.countDown()
      WearSend.SENT
    }
    assertTrue(done.await(5, TimeUnit.SECONDS))
    shadowOf(Looper.getMainLooper()).idle()

    assertEquals(listOf(0, 1, 2), order)
    assertEquals(listOf(1), notSent)
  }

  @Test
  fun `a stalled send gives up before the yield is asked again`() {
    assertTrue(SESSION_SEND_TIMEOUT_MS in 1 until YIELD_RESEND_MS)
  }
}
