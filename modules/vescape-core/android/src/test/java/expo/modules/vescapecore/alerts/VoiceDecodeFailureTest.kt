package expo.modules.vescapecore.alerts

import android.media.MediaCodec
import expo.modules.vescapecore.diagnostics.NativeFailureReport
import expo.modules.vescapecore.diagnostics.NativeFailureReporter
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.util.ReflectionHelpers
import org.robolectric.util.ReflectionHelpers.ClassParameter

@RunWith(RobolectricTestRunner::class)
@Config(manifest = Config.NONE, sdk = [35])
class VoiceDecodeFailureTest {
    private fun codecFailure(code: Int): MediaCodec.CodecException = ReflectionHelpers.callConstructor(
        MediaCodec.CodecException::class.java,
        ClassParameter.from(Int::class.javaPrimitiveType, code),
        ClassParameter.from(Int::class.javaPrimitiveType, 0),
        ClassParameter.from(String::class.java, "codec failed"),
    )

    @Test
    fun aReclaimedCodecIsRetriedOnce() {
        var attempts = 0
        val result = retryOnceOnCodecFailure {
            if (++attempts == 1) throw codecFailure(MediaCodec.CodecException.ERROR_RECLAIMED)
            "clip"
        }
        assertEquals("clip", result)
        assertEquals(2, attempts)
    }

    @Test
    fun aRepeatedCodecFailureReachesTheCaller() {
        var attempts = 0
        val thrown = assertThrows(MediaCodec.CodecException::class.java) {
            retryOnceOnCodecFailure<Unit> { throw codecFailure(1100 + attempts++) }
        }
        assertEquals(2, attempts)
        assertEquals(MediaCodec.CodecException.ERROR_RECLAIMED, thrown.errorCode)
    }

    @Test
    fun otherFailuresAreNotRetried() {
        var attempts = 0
        assertThrows(java.io.IOException::class.java) {
            retryOnceOnCodecFailure<Unit> { attempts++; throw java.io.IOException("missing asset") }
        }
        assertEquals(1, attempts)
    }

    @Test
    fun codecFailureReportsItsCodeAndDetails() {
        val reports = mutableListOf<NativeFailureReport>()
        val details = mapOf("asset" to "voice-nova/lines/a.m4a", "codec" to "c2.android.aac.decoder")
        NativeFailureReporter(reports::add)
            .report("alert_voice_prewarm", "audio_decode_failed", codecFailure(MediaCodec.CodecException.ERROR_RECLAIMED), details)
        assertEquals(
            listOf(NativeFailureReport("alert_voice_prewarm", "audio_decode_failed", "CodecException", MediaCodec.CodecException.ERROR_RECLAIMED, details)),
            reports,
        )
    }
}
