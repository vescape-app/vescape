package expo.modules.vescapecore.telemetry

import java.io.File
import java.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/**
 * @parity /modules/vescape-core/persistence-macos/RideTrackChunkCodecContract.swift `runRideTrackChunkCodecContract`
 */
class RideTrackChunkCodecHostTest {
  private val fixture = JSONObject(File("../shared/ride-track-chunk-codec-contract.json").readText())
  private val chains = fixture.getJSONArray("chains").objects().associate { it.getString("name") to fixes(it) }

  @Test fun encodeDecodeRoundTripsExactly() {
    for ((name, fixes) in chains) assertEquals(name, fixes, RideTrackChunkCodec.decode(RideTrackChunkCodec.encode(fixes)))
    System.getenv("VESCAPE_TRACK_CHUNK_GOLDEN_OUT")?.let { path ->
      File(path).writeText(JSONArray(chains.map { (name, fixes) ->
        JSONObject().put("chain", name).put("producer", "android")
          .put("base64", Base64.getEncoder().encodeToString(RideTrackChunkCodec.encode(fixes)))
      }).toString(1))
    }
  }

  @Test fun everyPlatformsGoldenBlobDecodesToItsChain() {
    val golden = fixture.getJSONArray("goldenBlobs").objects()
    val expected = listOf("android", "ios").flatMap { producer -> chains.keys.map { producer to it } }.toSet()
    assertEquals(expected, golden.map { it.getString("producer") to it.getString("chain") }.toSet())
    for (blob in golden) {
      assertEquals(blob.toString(), chains.getValue(blob.getString("chain")),
        RideTrackChunkCodec.decode(Base64.getDecoder().decode(blob.getString("base64"))))
    }
  }

  @Test fun malformedBlobsAreRejected() {
    for (blob in fixture.getJSONArray("rejectedBlobs").objects()) {
      assertThrows(blob.getString("name"), ChunkFormatException::class.java) {
        RideTrackChunkCodec.decode(Base64.getDecoder().decode(blob.getString("base64")))
      }
    }
  }

  private fun fixes(chain: JSONObject) = chain.getJSONArray("fixes").objects().map { f ->
    fun int(key: String) = if (f.isNull(key)) null else f.getInt(key)
    RideTrackFix(f.getLong("fixAtMs"), f.getInt("latitudeE7"), f.getInt("longitudeE7"), int("accuracyCm"),
      int("gpsSpeedCentiMps"), int("bearingCentiDeg"), int("altitudeCm"))
  }

  private fun JSONArray.objects() = List(length()) { getJSONObject(it) }
}
