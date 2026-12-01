package expo.modules.vescapecore.alerts

import app.vescape.core.alerts.FiredAlert
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * @parity /modules/vescape-core/ios/alerts/AlertMessageTemplateTests.swift
 */
class AlertMessageTemplateTest {
    private fun alert(
        controlId: String = "duty",
        value: Double = 75.0,
        threshold: Double = 70.0,
        thresholdMax: Double? = null,
    ) = FiredAlert(
        ruleId = "r1",
        controlId = controlId,
        value = value,
        threshold = threshold,
        thresholdMax = thresholdMax,
        spec = "tts:test",
        rangeDepth = null,
        firedAt = 0L,
    )

    @Test
    fun speedUnitsConvertPlaceholdersAndPreserveLiteralText() {
        val sample = alert(controlId = "speed", value = 40.2336, threshold = 40.0)
        val template = "{value} {unit} over {threshold} {unit}; literal km/h"
        assertEquals("25 mph over 25 mph; literal km/h",
            renderAlertMessageTemplate(template, sample, null, distanceUnit = "mi"))
        assertEquals("40 km/h over 40 km/h; literal km/h",
            renderAlertMessageTemplate(template, sample, null, distanceUnit = "km"))
        assertEquals(40.0, sample.threshold, 0.0)
    }

    @Test
    fun basicPlaceholdersRendered() {
        val result = renderAlertMessageTemplate(
            "{value} {unit} over {threshold} {unit}",
            alert(controlId = "duty", value = 75.0, threshold = 70.0),
            batteryPercent = null,
        )
        assertEquals("75 % over 70 %", result)
    }

    @Test
    fun batteryVoltagePlaceholderRendered() {
        val result = renderAlertMessageTemplate(
            "Battery {voltage} volts, {percent}%",
            alert(controlId = "battery", value = 48.5, threshold = 50.0),
            batteryPercent = 42.0,
        )
        assertEquals("Battery 48.5 volts, 42%", result)
    }

    @Test
    fun batteryPercentMissingRecordsDiagnostic() {
        val diagnostics = mutableListOf<String>()
        val result = renderAlertMessageTemplate(
            "Battery {voltage} volts, {percent}%",
            alert(controlId = "battery", value = 48.5, threshold = 50.0),
            batteryPercent = null,
            onDiagnostic = { name, _ -> diagnostics.add(name) },
        )
        assertEquals("Battery 48.5 volts, %", result)
        assertTrue(diagnostics.any { it == "alert_template_placeholder_unavailable" })
    }

    @Test
    fun batteryPlaceholdersUnavailableForNonBattery() {
        val diagnostics = mutableListOf<String>()
        val result = renderAlertMessageTemplate(
            "Speed {value} {unit} voltage={voltage} pct={percent}",
            alert(controlId = "speed", value = 25.0, threshold = 20.0),
            batteryPercent = 80.0,
            onDiagnostic = { name, _ -> diagnostics.add(name) },
        )
        assertEquals("Speed 25 km/h voltage= pct=", result)
        assertEquals(2, diagnostics.count { it == "alert_template_placeholder_unavailable" })
    }

    @Test
    fun unknownPlaceholderStrippedWithDiagnostic() {
        val diagnostics = mutableListOf<String>()
        val result = renderAlertMessageTemplate(
            "Alert {value} {unknown}",
            alert(controlId = "speed", value = 25.0, threshold = 20.0),
            batteryPercent = null,
            onDiagnostic = { name, _ -> diagnostics.add(name) },
        )
        assertEquals("Alert 25", result)
        assertTrue(diagnostics.any { it == "alert_template_unknown_placeholder" })
    }

    @Test
    fun noBracesInOutputWhenAllPlaceholdersResolved() {
        val result = renderAlertMessageTemplate(
            "{value} {unit}",
            alert(controlId = "motor-temp", value = 65.3, threshold = 60.0),
            batteryPercent = null,
        )
        assertFalse(result.contains('{'))
    }

    @Test
    fun unitMapCorrect() {
        assertEquals("km/h", alertControlUnit("speed"))
        assertEquals("V", alertControlUnit("battery"))
        assertEquals("%", alertControlUnit("duty"))
        assertEquals("°C", alertControlUnit("motor-temp"))
        assertEquals("A", alertControlUnit("motor-current"))
        assertEquals("°C", alertControlUnit("controller-temp"))
        assertEquals("A", alertControlUnit("batt-current"))
        assertEquals("°", alertControlUnit("imu"))
        assertEquals("", alertControlUnit("footpad"))
    }
}
