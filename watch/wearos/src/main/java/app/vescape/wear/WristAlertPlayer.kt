package app.vescape.wear

import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.SoundPool
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import androidx.annotation.MainThread
import java.io.IOException

private val CLIP_SLOTS = listOf("severity.warning", "severity.critical", "geiger.soft", "geiger.mid", "geiger.hard")
private const val CLIP_FOLDER = "alerts"
private const val MAX_STREAMS = 4

/**
 * TODO(watchOS parity): watchOS plays the same clips with `AVAudioPlayer` in #839.
 */
@MainThread
internal class WristAlertPlayer(context: Context) : WristAlertOutput {
    private val audioManager = context.getSystemService(AudioManager::class.java)
    private val hasSpeaker = context.packageManager.hasSystemFeature(PackageManager.FEATURE_AUDIO_OUTPUT)
    private val vibrator = context.getSystemService(Vibrator::class.java)
    private val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()
    private val soundPool = SoundPool.Builder().setMaxStreams(MAX_STREAMS).setAudioAttributes(attributes).build()
    private val samples = if (hasSpeaker) CLIP_SLOTS.mapNotNull { loadClip(context, it) }.toMap() else emptyMap()

    private fun loadClip(context: Context, slot: String): Pair<String, Int>? = try {
        context.assets.openFd("$CLIP_FOLDER/$slot.m4a").use { slot to soundPool.load(it, 1) }
    } catch (error: IOException) {
        WatchDiagnostics.recordStandalone("clip $slot missing: ${error.message}", warn = true)
        null
    }

    override fun playClip(slot: String) {
        val sample = samples[slot] ?: return
        if (audioManager.getStreamVolume(AudioManager.STREAM_ALARM) == 0) return
        soundPool.play(sample, 1f, 1f, 1, 0, 1f)
    }

    override fun vibratePattern(pattern: WristPattern) = vibrate(VibrationEffect.createWaveform(pattern.timingsMs, -1))

    override fun vibratePulse(step: WristGeigerStep) = vibrate(
        VibrationEffect.createOneShot(
            step.pulseMs,
            if (vibrator.hasAmplitudeControl()) step.amplitude else VibrationEffect.DEFAULT_AMPLITUDE,
        ),
    )

    private fun vibrate(effect: VibrationEffect) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
        } else {
            @Suppress("DEPRECATION")
            vibrator.vibrate(effect, attributes)
        }
    }

    fun release() = soundPool.release()
}
