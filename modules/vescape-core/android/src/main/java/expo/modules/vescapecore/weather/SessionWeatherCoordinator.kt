package expo.modules.vescapecore.weather

import android.content.Context
import androidx.annotation.MainThread
import expo.modules.vescapecore.alerts.VoiceAnnouncement
import expo.modules.vescapecore.recording.RecordingStorageFailure
import expo.modules.vescapecore.telemetry.weatherObservationRecorder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * @parity /modules/vescape-core/ios/weather/SessionWeatherCoordinator.swift `SessionWeatherCoordinator`
 */
@MainThread
internal class SessionWeatherCoordinator(
    private val appContext: Context,
    private val ioScope: CoroutineScope,
    private val isLive: () -> Boolean,
    private val speakAdvisory: (VoiceAnnouncement) -> Unit,
    private val emitEvent: (String, Map<String, Any?>) -> Unit,
    private val weatherCoordinator: WeatherCoordinator = WeatherCoordinator.get(),
) {
    private val alerts = WeatherAlertMonitor(
        isLive = isLive,
        speak = { line -> speakAdvisory(line.voiceAnnouncement()) },
    )
    private var changeUnsubscribe: (() -> Unit)? = null
    private var observationUnsubscribe: (() -> Unit)? = null

    fun start() {
        changeUnsubscribe = weatherCoordinator.addChangeListener(::onWeatherChanged)
        observationUnsubscribe = weatherCoordinator.addChangeListener(::storeObservation)
        weatherCoordinator.current?.let(::onWeatherChanged)
    }

    fun stop() {
        changeUnsubscribe?.invoke()
        changeUnsubscribe = null
        observationUnsubscribe?.invoke()
        observationUnsubscribe = null
    }

    fun updateSettings(settings: WeatherAlertSettings) {
        alerts.settings = settings
    }

    fun onPosition(latitude: Double, longitude: Double) {
        weatherCoordinator.onPosition(latitude, longitude)
    }

    fun onBoardReady() {
        weatherCoordinator.refresh()
    }

    fun onRideEnded() {
        alerts.rideEnded()
    }

    private fun onWeatherChanged(weather: Weather?) {
        if (weather == null) return
        emitEvent("onWeather", mapOf("weather" to weather.toMap()))
        alerts.evaluate(weather)
    }

    private fun storeObservation(weather: Weather?) {
        val observation = weather?.observation() ?: return
        val recorder = weatherObservationRecorder(appContext)
        val ticket = recorder.ticket()
        ioScope.launch {
            try {
                recorder.record(observation, ticket)
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                RecordingStorageFailure.report("weather_observations", "write_failed", error)
            }
        }
    }
}
