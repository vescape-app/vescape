package expo.modules.vescapecore.location

import org.json.JSONArray
import org.json.JSONObject

internal object LegalPolicyFixtures {
  val publishedBody: String = resource("data/legal-policies.json")

  private val shared = JSONObject(resource("legal-policy-document-cases.json"))

  data class Case(val name: String, val valid: Boolean, val body: String)

  fun cases(): List<Case> {
    val rows = shared.getJSONArray("cases")
    return List(rows.length()) { index ->
      val row = rows.getJSONObject(index)
      val policies = JSONArray().put(policy(row.optJSONObject("policy"), row.optJSONArray("omitFromPolicy")))
      row.optJSONObject("second")?.let { policies.put(policy(it)) }
      val document = JSONObject().put("revision", 1).put("policies", policies)
        .with(row.optJSONObject("document"), row.optJSONArray("omitFromDocument"))
      Case(row.getString("name"), row.getBoolean("valid"), document.toString())
    }
  }

  fun body(revision: Int, vararg policies: Map<String, Any?>): String =
    JSONObject()
      .put("revision", revision)
      .put("policies", JSONArray(policies.map { policy(JSONObject(it.mapValues { (_, value) -> value ?: JSONObject.NULL })) }))
      .toString()

  private fun policy(overrides: JSONObject?, omit: JSONArray? = null): JSONObject =
    JSONObject(shared.getJSONObject("policy").toString()).with(overrides, omit)

  private fun JSONObject.with(overrides: JSONObject?, omit: JSONArray?): JSONObject = apply {
    overrides?.keys()?.forEach { put(it, overrides.get(it)) }
    omit?.let { keys -> repeat(keys.length()) { remove(keys.getString(it)) } }
  }

  private fun resource(name: String): String =
    requireNotNull(javaClass.classLoader?.getResource(name)) { "Missing test resource $name" }.readText()
}
