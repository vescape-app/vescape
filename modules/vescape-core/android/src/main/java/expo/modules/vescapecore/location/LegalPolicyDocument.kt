package expo.modules.vescapecore.location

import java.time.LocalDate
import java.util.Locale
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject

internal data class LegalPolicySpeeds(
  val warningSpeedKmh: Double,
  val limitSpeedKmh: Double,
)

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyDocument.swift `LegalPolicyDetails`
 * @parity /modules/vescape-core/src/index.ts `LegalPolicyDetails`
 */
internal data class LegalPolicyDetails(
  val vehicleScope: String,
  val where: String,
  val equipment: String,
  val insurance: String,
  val notes: String,
) {
  fun toMap(): Map<String, Any?> = mapOf(
    "vehicleScope" to vehicleScope,
    "where" to where,
    "equipment" to equipment,
    "insurance" to insurance,
    "notes" to notes,
  )
}

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyDocument.swift `LegalPolicy`
 * @parity /modules/vescape-core/src/index.ts `LegalPolicy`
 */
internal data class LegalPolicy(
  val name: String,
  val code: String,
  val alpha3: String,
  val legalSpeedKmh: Double?,
  val warningSpeedKmh: Double?,
  val referenceSpeedKmh: Double?,
  val status: String,
  val confidence: String,
  val labelCoordinate: List<Double>,
  val speedLimitBasis: String,
  val warningText: String?,
  val sourceUrl: String,
  val checkedAt: String,
  val details: LegalPolicyDetails,
) {
  val limitSpeedKmh: Double? get() = legalSpeedKmh ?: referenceSpeedKmh

  val speeds: LegalPolicySpeeds?
    get() {
      val limit = limitSpeedKmh ?: return null
      val warning = warningSpeedKmh ?: (limit - DEFAULT_WARNING_MARGIN_KMH).takeIf { it > 0.0 } ?: return null
      return LegalPolicySpeeds(warningSpeedKmh = warning, limitSpeedKmh = limit)
    }

  fun toMap(): Map<String, Any?> = mapOf(
    "name" to name,
    "code" to code,
    "alpha3" to alpha3,
    "legalSpeedKmh" to legalSpeedKmh,
    "warningSpeedKmh" to warningSpeedKmh,
    "referenceSpeedKmh" to referenceSpeedKmh,
    "status" to status,
    "confidence" to confidence,
    "labelCoordinate" to labelCoordinate,
    "speedLimitBasis" to speedLimitBasis,
    "warningText" to warningText,
    "sourceUrl" to sourceUrl,
    "checkedAt" to checkedAt,
    "details" to details.toMap(),
  )

  private companion object {
    /**
     * @parity /modules/vescape-core/ios/location/LegalPolicyDocument.swift `defaultWarningMarginKmh`
     */
    const val DEFAULT_WARNING_MARGIN_KMH = 5.0
  }
}

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyDocument.swift `LegalPolicyDocument`
 * @parity /modules/vescape-core/src/index.ts `LegalPolicyDocument`
 */
internal data class LegalPolicyDocument(val revision: Long, val policies: List<LegalPolicy>) {
  private val speedsByCode: Map<String, LegalPolicySpeeds> = buildMap {
    policies.forEach { policy -> policy.speeds?.let { put(policy.code, it) } }
  }

  val countryCodesWithSpeeds: Set<String> get() = speedsByCode.keys

  fun speeds(countryCode: String): LegalPolicySpeeds? = speedsByCode[countryCode.trim().uppercase(Locale.ROOT)]

  fun toMap(): Map<String, Any?> = mapOf("revision" to revision, "policies" to policies.map(LegalPolicy::toMap))

  companion object {
    val EMPTY = LegalPolicyDocument(revision = 0, policies = emptyList())

    fun parse(body: String): LegalPolicyDocument? = try {
      parseLegalPolicyDocument(JSONObject(body))
    } catch (_: Exception) {
      null
    }
  }
}

private const val MAX_REVISION = 9_007_199_254_740_991.0
private val ALPHA2 = Regex("[A-Z]{2}")
private val ALPHA3 = Regex("[A-Z]{3}")
private val ISO_DATE = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
private val STATUSES = setOf("likelyLegal", "restricted", "notRoadLegal", "unknown")
private val CONFIDENCES = setOf("high", "medium", "low")

/**
 * @parity /modules/vescape-core/ios/location/LegalPolicyDocument.swift `parseLegalPolicyDocument`
 */
private fun parseLegalPolicyDocument(root: JSONObject): LegalPolicyDocument {
  val revision = root.finiteNumber("revision")
  require(revision % 1.0 == 0.0 && revision in 1.0..MAX_REVISION)
  val rows = root.getJSONArray("policies")
  val policies = List(rows.length()) { parseLegalPolicy(rows.getJSONObject(it)) }
  require(policies.isNotEmpty())
  require(policies.distinctBy { it.code }.size == policies.size)
  require(policies.distinctBy { it.alpha3 }.size == policies.size)
  return LegalPolicyDocument(revision.toLong(), policies)
}

private fun parseLegalPolicy(row: JSONObject): LegalPolicy {
  val details = row.getJSONObject("details")
  val policy = LegalPolicy(
    name = row.text("name"),
    code = row.text("code").also { require(ALPHA2.matches(it)) },
    alpha3 = row.text("alpha3").also { require(ALPHA3.matches(it)) },
    legalSpeedKmh = row.speedKmh("legalSpeedKmh"),
    warningSpeedKmh = row.speedKmh("warningSpeedKmh"),
    referenceSpeedKmh = row.speedKmh("referenceSpeedKmh"),
    status = row.text("status").also { require(it in STATUSES) },
    confidence = row.text("confidence").also { require(it in CONFIDENCES) },
    labelCoordinate = coordinate(row.getJSONArray("labelCoordinate")),
    speedLimitBasis = row.text("speedLimitBasis"),
    warningText = if (row.get("warningText") == JSONObject.NULL) null else row.text("warningText"),
    sourceUrl = row.text("sourceUrl").also { require(isHttpsUrl(it)) },
    checkedAt = row.text("checkedAt").also {
      require(ISO_DATE.matches(it))
      LocalDate.parse(it)
    },
    details = LegalPolicyDetails(
      vehicleScope = details.text("vehicleScope"),
      where = details.text("where"),
      equipment = details.text("equipment"),
      insurance = details.text("insurance"),
      notes = details.text("notes"),
    ),
  )
  val limit = policy.limitSpeedKmh
  require(limit == null || policy.warningSpeedKmh == null || policy.warningSpeedKmh < limit)
  return policy
}

private fun JSONObject.text(key: String): String =
  requireNotNull(get(key) as? String).also { require(it.isNotEmpty()) }

private fun JSONObject.finiteNumber(key: String): Double = finiteNumber(get(key))

private fun finiteNumber(value: Any): Double =
  requireNotNull(value as? Number).toDouble().also { require(it.isFinite()) }

private fun JSONObject.speedKmh(key: String): Double? =
  if (get(key) == JSONObject.NULL) null else finiteNumber(key).also { require(it > 0.0) }

private fun coordinate(value: JSONArray): List<Double> {
  require(value.length() == 2)
  val longitude = finiteNumber(value.get(0))
  val latitude = finiteNumber(value.get(1))
  require(longitude in -180.0..180.0 && latitude in -90.0..90.0)
  return listOf(longitude, latitude)
}

private fun isHttpsUrl(value: String): Boolean = value.toHttpUrlOrNull()?.isHttps == true
