package expo.modules.vescapecore.location

import java.util.Locale
import org.json.JSONException
import org.json.JSONObject

internal data class LegalPolicySpeeds(
  val warningSpeedKmh: Double,
  val limitSpeedKmh: Double,
)

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyDocument.swift `LegalPolicyDocument`
 * @parity /modules/vescape-core/src/index.ts `LegalPolicyDocument`
 */
internal data class LegalPolicyDocument(
  val version: String?,
  val json: String,
  private val speedsByCode: Map<String, LegalPolicySpeeds>,
) {
  val countryCodesWithSpeeds: Set<String> get() = speedsByCode.keys

  fun speeds(countryCode: String): LegalPolicySpeeds? = speedsByCode[countryCode.trim().uppercase(Locale.ROOT)]

  companion object {
    /**
     * @parity /modules/vescape-core/ios/location/LegalPolicyDocument.swift `defaultWarningMarginKmh`
     */
    private const val DEFAULT_WARNING_MARGIN_KMH = 5.0

    val EMPTY = LegalPolicyDocument(version = null, json = """{"policies":[]}""", speedsByCode = emptyMap())

    fun parse(json: String): LegalPolicyDocument? = try {
      val root = JSONObject(json)
      val rows = root.getJSONArray("policies")
      val speedsByCode = buildMap {
        for (index in 0 until rows.length()) {
          val row = rows.getJSONObject(index)
          speeds(row)?.let { put(row.getString("code"), it) }
        }
      }
      LegalPolicyDocument(root.getString("version"), json, speedsByCode)
    } catch (_: JSONException) {
      null
    }

    private fun speeds(row: JSONObject): LegalPolicySpeeds? {
      val limit = row.speedKmh("legalSpeedKmh") ?: row.speedKmh("referenceSpeedKmh") ?: return null
      val warning = row.speedKmh("warningSpeedKmh") ?: (limit - DEFAULT_WARNING_MARGIN_KMH)
      return if (warning > 0.0) LegalPolicySpeeds(warningSpeedKmh = warning, limitSpeedKmh = limit) else null
    }

    private fun JSONObject.speedKmh(key: String): Double? = optDouble(key).takeIf { it > 0.0 }
  }
}
