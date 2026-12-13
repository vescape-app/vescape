package expo.modules.vescapecore.splash

import android.content.Context
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PathMeasure
import android.graphics.RadialGradient
import android.graphics.RectF
import android.graphics.Shader
import android.os.SystemClock
import android.view.Choreographer
import android.view.View
import androidx.core.graphics.PathParser
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/**
 * Adaptive vector launch splash animation drawn natively on the UI thread before JS boots:
 * 1. Starts with the Vescape sygnet centered at [START_SYGNET_SCALE] on the system light/dark bg.
 * 2. Slides the sygnet left into the full wordmark lockup while revealing letters right-to-left
 *    along their stroke centerlines with a mint -> teal -> sky -> wordmark-color trail.
 * 3. Expands a radial color-to-slate wave from the screen center across the 1:1 HUD wireframe
 *    (DualGauge arcs + zero ticks, RimTempArcs, battery bar, and 5 corner/board buttons).
 * 4. Keeps a slow drift + periodic "wziuuuu" shimmer on the sygnet while waiting for JS.
 * 5. On [startExit], erases the letters and sygnet rapidly along their paths while the background
 *    and UI wireframe melt smoothly into the live app.
 *
 * @parity /modules/vescape-core/ios/splash/LaunchSplash.swift
 * TODO(ios parity): port the vector sygnet-to-wordmark + radial HUD wireframe intro & stroke-erase exit once Android presets are finalized.
 */
internal class LaunchSplashView(context: Context) : View(context) {
  companion object {
    const val HOLD_MS = 340L
    const val SLIDE_MS = 460L
    const val LOGO_WIDTH_DP = 260f
    const val START_SYGNET_SCALE = 1.35f
    const val LETTER_STAGGER_MS = 80L
    const val LETTER_DUR_MS = 1000L
    const val TRAIL_WIDTH = 0.20f
    const val RTL_ORDER = true
    const val FLOW_CYCLE_MS = 2200f
    private const val FLOW_DRIFT_WEIGHT = 0.08f
    private const val FLOW_BURST_START = 0.60f
    private const val FLOW_BURST_END = 0.92f
    const val HUD_DELAY_MS = 700L
    const val HUD_DUR_MS = 1800L
    const val EXIT_LOGO_MS = 500L
    const val EXIT_BG_FADE_MS = 1000L
    private const val UI_STROKE_DP = 1.4f

    private const val VIEWBOX_W = 1221f
    private const val VIEWBOX_H = 375f
    private const val TRAIL_STEPS = 16

    // Dark theme palette
    private const val DARK_BG = 0xFF111827.toInt()
    private const val DARK_WORDMARK = 0xFFF8FAFC.toInt()
    private const val DARK_SKELETON = 0xFF243044.toInt()

    // Light theme palette (matches neutralColors.light in src/constants/theme.ts)
    private const val LIGHT_BG = 0xFFFFFFFF.toInt()
    private const val LIGHT_WORDMARK = 0xFF0F172A.toInt()
    private const val LIGHT_SKELETON = 0xFFD9E1E8.toInt()

    private const val SKY_COLOR = 0xFF38BDF8.toInt()
    private const val TEAL_COLOR = 0xFF14B8A6.toInt()
    private const val MINT_COLOR = 0xFF09FCE1.toInt()

    val INTRO_END_MS: Long = maxOf(
      HOLD_MS + SLIDE_MS,
      HOLD_MS + (SLIDE_MS * 0.22f).toLong() + 6 * LETTER_STAGGER_MS + LETTER_DUR_MS,
      HOLD_MS + HUD_DELAY_MS + HUD_DUR_MS,
    )

    private const val SYGNET_DATA = "M465.749 42.5L419.227 154.206H409.478L452.251 51.5H331.017C323.944 51.5 317.565 55.7576 314.854 62.29L226.039 276.223C217.026 297.933 186.308 298.031 177.155 276.38L112.986 124.57C106.976 110.351 86.8371 110.314 80.7734 124.511L41.8154 215.726H96.9727L86.9727 224.726H28.1846L72.4971 120.976C81.6793 99.4769 112.175 99.5336 121.276 121.066L185.445 272.876C191.489 287.174 211.774 287.109 217.727 272.772L306.542 58.8389C310.649 48.9472 320.306 42.5 331.017 42.5H465.749Z"
    private const val SYGNET_CENTER_DATA = "M 95 220 L 35 220 L 76 123 C 85 104 108 104 117 123 L 181 274 C 190 293 213 293 222 274 L 310 61 C 316 49 324 47 334 47 L 459 47 L 413 156"

    private data class LetterSpec(val glyphData: String, val centerData: String)

    private val LETTER_SPECS = listOf(
    LetterSpec(
      glyphData = "M352.706 291L310.174 189.08H320.562L357.998 280.612L395.63 189.08H405.43L362.898 291H352.706Z",
      centerData = "M 314 185 L 358 291 L 402 185",
    ),
    LetterSpec(
      glyphData = "M486.328 292.96C479.141 292.96 472.477 291.588 466.336 288.844C460.194 285.969 454.837 282.115 450.264 277.28C445.821 272.315 442.293 266.631 439.68 260.228C437.197 253.695 435.956 246.835 435.956 239.648C435.956 229.979 438.112 221.224 442.424 213.384C446.736 205.544 452.681 199.272 460.26 194.568C467.838 189.733 476.332 187.316 485.74 187.316C495.409 187.316 503.968 189.733 511.416 194.568C518.864 199.403 524.744 205.805 529.056 213.776C533.498 221.616 535.72 230.24 535.72 239.648C535.72 240.432 535.72 241.216 535.72 242C535.72 242.784 535.654 243.437 535.524 243.96H446.148C446.67 251.669 448.826 258.66 452.616 264.932C456.405 271.204 461.24 276.169 467.12 279.828C473.13 283.356 479.664 285.12 486.72 285.12C493.776 285.12 500.44 283.291 506.712 279.632C512.984 275.973 517.361 271.269 519.844 265.52L528.468 267.872C526.508 272.707 523.372 277.019 519.06 280.808C514.878 284.597 509.913 287.603 504.164 289.824C498.545 291.915 492.6 292.96 486.328 292.96ZM445.756 236.316H526.312C525.789 228.345 523.698 221.289 520.04 215.148C516.381 209.007 511.546 204.172 505.536 200.644C499.656 197.116 493.122 195.352 485.936 195.352C478.749 195.352 472.216 197.116 466.336 200.644C460.456 204.172 455.686 209.007 452.028 215.148C448.369 221.289 446.278 228.345 445.756 236.316Z",
      centerData = "M 441 240 L 531 240 C 531 209 511 191 486 191 C 458 191 441 212 441 240 C 441 269 460 289 487 289 C 507 289 522 280 530 265",
    ),
    LetterSpec(
      glyphData = "M610.985 292.96C602.884 292.96 595.371 291.588 588.445 288.844C581.52 286.1 575.444 281.919 570.217 276.3L574.725 269.44C580.344 274.797 586.028 278.717 591.777 281.2C597.527 283.552 603.799 284.728 610.593 284.728C619.348 284.728 626.404 282.899 631.761 279.24C637.249 275.581 639.993 270.485 639.993 263.952C639.993 259.509 638.687 256.112 636.073 253.76C633.591 251.277 629.932 249.317 625.097 247.88C620.393 246.312 614.644 244.679 607.849 242.98C600.924 241.151 595.044 239.256 590.209 237.296C585.505 235.336 581.977 232.788 579.625 229.652C577.273 226.516 576.097 222.269 576.097 216.912C576.097 210.248 577.731 204.76 580.997 200.448C584.395 196.005 588.903 192.739 594.521 190.648C600.271 188.427 606.608 187.316 613.533 187.316C621.504 187.316 628.429 188.623 634.309 191.236C640.32 193.849 644.893 197.312 648.029 201.624L642.737 207.896C639.471 203.715 635.224 200.644 629.997 198.684C624.771 196.593 619.021 195.548 612.749 195.548C608.045 195.548 603.603 196.201 599.421 197.508C595.24 198.815 591.843 200.971 589.229 203.976C586.747 206.851 585.505 210.771 585.505 215.736C585.505 219.656 586.42 222.727 588.249 224.948C590.209 227.169 593.084 228.999 596.873 230.436C600.663 231.743 605.367 233.18 610.985 234.748C618.956 236.708 625.816 238.733 631.565 240.824C637.315 242.915 641.757 245.659 644.893 249.056C648.029 252.323 649.597 256.961 649.597 262.972C649.597 272.249 646.069 279.567 639.013 284.924C631.957 290.281 622.615 292.96 610.985 292.96Z",
      centerData = "M 647 205 C 638 195 625 191 612 191 C 591 191 581 202 581 216 C 581 232 595 236 613 240 C 634 245 645 251 645 264 C 645 280 631 289 611 289 C 594 289 581 283 571 271",
    ),
    LetterSpec(
      glyphData = "M737.506 292.96C730.45 292.96 723.852 291.588 717.71 288.844C711.569 285.969 706.212 282.115 701.638 277.28C697.065 272.315 693.472 266.631 690.858 260.228C688.376 253.825 687.134 246.965 687.134 239.648C687.134 229.848 689.29 221.028 693.602 213.188C697.914 205.348 703.86 199.076 711.438 194.372C719.017 189.668 727.641 187.316 737.31 187.316C746.588 187.316 754.754 189.472 761.81 193.784C768.866 197.965 774.158 203.715 777.686 211.032L768.082 214.168C765.077 208.549 760.765 204.172 755.146 201.036C749.658 197.769 743.582 196.136 736.918 196.136C729.47 196.136 722.741 198.031 716.73 201.82C710.72 205.609 705.885 210.836 702.226 217.5C698.698 224.033 696.934 231.416 696.934 239.648C696.934 247.749 698.764 255.197 702.422 261.992C706.081 268.787 710.916 274.209 716.926 278.26C723.068 282.18 729.797 284.14 737.114 284.14C741.818 284.14 746.392 283.291 750.834 281.592C755.408 279.763 759.328 277.411 762.594 274.536C765.992 271.661 768.213 268.591 769.258 265.324L778.862 268.068C777.164 272.903 774.224 277.215 770.042 281.004C765.861 284.663 760.961 287.603 755.342 289.824C749.854 291.915 743.909 292.96 737.506 292.96Z",
      centerData = "M 776 213 C 766 199 753 191 737 191 C 710 191 692 212 692 240 C 692 268 710 289 737 289 C 755 289 769 281 776 265",
    ),
    LetterSpec(
      glyphData = "M814.127 261.6C814.127 255.459 815.956 250.167 819.615 245.724C823.274 241.151 828.304 237.623 834.707 235.14C841.11 232.527 848.492 231.22 856.855 231.22C862.082 231.22 867.504 231.677 873.123 232.592C878.742 233.507 883.772 234.748 888.215 236.316V226.712C888.215 217.304 885.471 209.791 879.983 204.172C874.626 198.553 867.178 195.744 857.639 195.744C852.543 195.744 847.251 196.789 841.763 198.88C836.275 200.971 830.656 203.976 824.907 207.896L820.791 200.84C827.455 196.397 833.858 193.065 839.999 190.844C846.271 188.492 852.478 187.316 858.619 187.316C870.771 187.316 880.375 190.909 887.431 198.096C894.487 205.283 898.015 215.083 898.015 227.496V278.064C898.015 279.632 898.342 280.808 898.995 281.592C899.779 282.376 900.89 282.833 902.327 282.964V291C901.151 291.131 900.171 291.196 899.387 291.196C898.603 291.196 897.95 291.196 897.427 291.196C894.944 290.804 892.984 289.759 891.547 288.06C890.24 286.361 889.522 284.467 889.391 282.376V274.34C884.687 280.22 878.611 284.793 871.163 288.06C863.846 291.327 856.136 292.96 848.035 292.96C841.632 292.96 835.818 291.588 830.591 288.844C825.495 286.1 821.444 282.376 818.439 277.672C815.564 272.837 814.127 267.48 814.127 261.6ZM884.295 270.028C885.602 268.329 886.582 266.696 887.235 265.128C887.888 263.56 888.215 262.123 888.215 260.816V243.96C883.511 242.131 878.611 240.759 873.515 239.844C868.419 238.929 863.192 238.472 857.835 238.472C847.643 238.472 839.346 240.497 832.943 244.548C826.671 248.599 823.535 254.087 823.535 261.012C823.535 265.324 824.646 269.309 826.867 272.968C829.088 276.627 832.159 279.567 836.079 281.788C840.13 284.009 844.768 285.12 849.995 285.12C857.312 285.12 864.042 283.748 870.183 281.004C876.455 278.129 881.159 274.471 884.295 270.028Z",
      centerData = "M 821 205 C 835 195 848 191 859 191 C 881 191 893 206 893 228 L 893 263 C 885 279 870 289 850 289 C 831 289 819 277 819 261 C 819 245 833 235 857 235 C 871 235 883 237 893 241 L 893 284 C 893 287 898 288 905 288",
    ),
    LetterSpec(
      glyphData = "M999.172 292.96C990.418 292.96 982.578 290.673 975.652 286.1C968.858 281.396 963.37 275.712 959.188 269.048V332.748H949.388V189.08H958.404V209.464C962.586 202.931 968.139 197.639 975.064 193.588C981.99 189.407 989.307 187.316 997.016 187.316C1004.2 187.316 1010.74 188.819 1016.62 191.824C1022.5 194.699 1027.59 198.684 1031.9 203.78C1036.35 208.745 1039.74 214.364 1042.1 220.636C1044.58 226.908 1045.82 233.441 1045.82 240.236C1045.82 249.644 1043.86 258.399 1039.94 266.5C1036.02 274.471 1030.53 280.873 1023.48 285.708C1016.55 290.543 1008.45 292.96 999.172 292.96ZM996.82 284.14C1002.83 284.14 1008.19 282.899 1012.89 280.416C1017.73 277.933 1021.84 274.601 1025.24 270.42C1028.64 266.239 1031.25 261.535 1033.08 256.308C1034.91 251.081 1035.82 245.724 1035.82 240.236C1035.82 234.356 1034.78 228.803 1032.69 223.576C1030.6 218.219 1027.66 213.515 1023.87 209.464C1020.21 205.413 1015.9 202.212 1010.93 199.86C1006.1 197.377 1000.81 196.136 995.056 196.136C991.528 196.136 987.739 196.855 983.688 198.292C979.768 199.729 975.979 201.755 972.32 204.368C968.792 206.981 965.852 209.987 963.5 213.384C961.148 216.651 959.711 220.048 959.188 223.576V257.092C961.54 262.057 964.546 266.631 968.204 270.812C971.994 274.863 976.371 278.129 981.336 280.612C986.302 282.964 991.463 284.14 996.82 284.14Z",
      centerData = "M 954 186 L 954 335 M 954 220 C 963 201 978 191 996 191 C 1022 191 1041 212 1041 240 C 1041 268 1022 289 997 289 C 979 289 964 279 954 261",
    ),
    LetterSpec(
      glyphData = "M1134.28 292.96C1127.09 292.96 1120.43 291.588 1114.28 288.844C1108.14 285.969 1102.79 282.115 1098.21 277.28C1093.77 272.315 1090.24 266.631 1087.63 260.228C1085.15 253.695 1083.9 246.835 1083.9 239.648C1083.9 229.979 1086.06 221.224 1090.37 213.384C1094.68 205.544 1100.63 199.272 1108.21 194.568C1115.79 189.733 1124.28 187.316 1133.69 187.316C1143.36 187.316 1151.92 189.733 1159.36 194.568C1166.81 199.403 1172.69 205.805 1177 213.776C1181.45 221.616 1183.67 230.24 1183.67 239.648C1183.67 240.432 1183.67 241.216 1183.67 242C1183.67 242.784 1183.6 243.437 1183.47 243.96H1094.1C1094.62 251.669 1096.77 258.66 1100.56 264.932C1104.35 271.204 1109.19 276.169 1115.07 279.828C1121.08 283.356 1127.61 285.12 1134.67 285.12C1141.72 285.12 1148.39 283.291 1154.66 279.632C1160.93 275.973 1165.31 271.269 1167.79 265.52L1176.42 267.872C1174.46 272.707 1171.32 277.019 1167.01 280.808C1162.83 284.597 1157.86 287.603 1152.11 289.824C1146.49 291.915 1140.55 292.96 1134.28 292.96ZM1093.7 236.316H1174.26C1173.74 228.345 1171.65 221.289 1167.99 215.148C1164.33 209.007 1159.49 204.172 1153.48 200.644C1147.6 197.116 1141.07 195.352 1133.88 195.352C1126.7 195.352 1120.16 197.116 1114.28 200.644C1108.4 204.172 1103.63 209.007 1099.98 215.148C1096.32 221.289 1094.23 228.345 1093.7 236.316Z",
      centerData = "M 1089 240 L 1179 240 C 1179 209 1159 191 1134 191 C 1106 191 1089 212 1089 240 C 1089 269 1108 289 1135 289 C 1155 289 1170 280 1178 265",
    )
    )
  }

  private class Contour(val path: Path, val length: Float)

  private class MeasuredPath(
    val glyphPath: Path,
    val contours: List<Contour>,
    val totalLength: Float,
  ) {
    fun extractSegment(startFrac: Float, endFrac: Float, dst: Path): Boolean {
      dst.reset()
      val s = startFrac.coerceIn(0f, 1f) * totalLength
      val e = endFrac.coerceIn(0f, 1f) * totalLength
      if (e - s <= 0.4f) return false

      var cursor = 0f
      var added = false
      val pm = PathMeasure()
      for (c in contours) {
        val cEnd = cursor + c.length
        if (e > cursor && s < cEnd) {
          val localS = max(0f, s - cursor)
          val localE = min(c.length, e - cursor)
          if (localE - localS > 0.2f) {
            pm.setPath(c.path, false)
            if (pm.getSegment(localS, localE, dst, true)) {
              added = true
            }
          }
        }
        cursor = cEnd
      }
      return added
    }
  }

  private fun compileMeasured(glyphData: String, centerData: String): MeasuredPath {
    val glyph = PathParser.createPathFromPathData(glyphData)
    val center = PathParser.createPathFromPathData(centerData)
    val pm = PathMeasure(center, false)
    val contours = mutableListOf<Contour>()
    var total = 0f
    do {
      val len = pm.length
      if (len > 0f) {
        val sub = Path()
        pm.getSegment(0f, len, sub, true)
        contours.add(Contour(sub, len))
        total += len
      }
    } while (pm.nextContour())
    return MeasuredPath(glyph, contours, max(total, 1f))
  }

  private val isDark: Boolean =
    (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
  private val bgColor: Int = if (isDark) DARK_BG else LIGHT_BG
  private val wordmarkColor: Int = if (isDark) DARK_WORDMARK else LIGHT_WORDMARK
  private val skeletonColor: Int = if (isDark) DARK_SKELETON else LIGHT_SKELETON

  private val sygnet: MeasuredPath = compileMeasured(SYGNET_DATA, SYGNET_CENTER_DATA)
  private val letters: List<MeasuredPath> = LETTER_SPECS.map { spec ->
    compileMeasured(spec.glyphData, spec.centerData)
  }

  private val trailColors: IntArray = IntArray(TRAIL_STEPS) { i ->
    sampleWordmarkRamp((i + 1).toFloat() / TRAIL_STEPS)
  }

  private val bgPaint = Paint().apply {
    style = Paint.Style.FILL
    color = bgColor
  }

  private val sygnetPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.FILL
  }
  private val sygnetEraseBasePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 32f
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val sygnetEraseTrailPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 32f
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val sygnetShader = LinearGradient(
    35f,
    222f,
    35f + 874.768f,
    222f - 259.9022f,
    intArrayOf(SKY_COLOR, TEAL_COLOR, MINT_COLOR, TEAL_COLOR, SKY_COLOR),
    floatArrayOf(0f, 0.38f, 0.50f, 0.75f, 1f),
    Shader.TileMode.REPEAT,
  )
  private val sygnetMatrix = Matrix()

  private val letterStrokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = 26f
    strokeCap = Paint.Cap.ROUND
    strokeJoin = Paint.Join.ROUND
  }
  private val letterFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.FILL
    color = wordmarkColor
  }
  private val segmentPath = Path()

  private val uiArcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.BUTT
  }
  private val uiTickPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.BUTT
  }
  private val uiRimPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.BUTT
  }
  private val uiBtnPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeCap = Paint.Cap.BUTT
  }

  private val topArcsPath = Path()
  private val topTicksPath = Path()
  private val bottomRimPath = Path()
  private val buttonsPath = Path()

  private var insetTopPx = 0
  private var insetBottomPx = 0
  private var startTimeMs = SystemClock.uptimeMillis()
  private var exitStartMs: Long? = null
  private var onExitFinished: (() -> Unit)? = null
  private var exitDispatched = false
  private var running = false

  private val frameCallback = object : Choreographer.FrameCallback {
    override fun doFrame(frameTimeNanos: Long) {
      if (!running) return
      invalidate()
      Choreographer.getInstance().postFrameCallback(this)
    }
  }

  init {
    setBackgroundColor(Color.TRANSPARENT)
    isClickable = true // swallow touches while visible
    sygnetPaint.shader = sygnetShader
    sygnetEraseBasePaint.shader = sygnetShader

    ViewCompat.setOnApplyWindowInsetsListener(this) { _, insets ->
      val statusTop = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.statusBars()).top
      val navBottom = insets.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars()).bottom
      if (statusTop != insetTopPx || navBottom != insetBottomPx) {
        insetTopPx = statusTop
        insetBottomPx = navBottom
        rebuildUiGeometry(width, height)
      }
      insets
    }
  }

  fun elapsedMs(): Long = max(0L, SystemClock.uptimeMillis() - startTimeMs)

  fun startExit(onFinished: () -> Unit) {
    if (exitStartMs != null) return
    exitStartMs = SystemClock.uptimeMillis()
    onExitFinished = onFinished
    isClickable = false // let the rider interact immediately as the app fades in
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    startTimeMs = SystemClock.uptimeMillis()
    ViewCompat.requestApplyInsets(this)
    running = true
    Choreographer.getInstance().postFrameCallback(frameCallback)
  }

  override fun onDetachedFromWindow() {
    running = false
    Choreographer.getInstance().removeFrameCallback(frameCallback)
    super.onDetachedFromWindow()
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    rebuildUiGeometry(w, h)
  }

  private fun rebuildUiGeometry(wPx: Int, hPx: Int) {
    if (wPx <= 0 || hPx <= 0) return
    val d = resources.displayMetrics.density
    val wDp = wPx / d
    val hDp = hPx / d
    val insetTopDp = insetTopPx / d
    val insetBottomDp = insetBottomPx / d

    // Top DualGaugePair geometry (exact 1:1 with LiveHud + DualGauge + DualGaugePair)
    val edge = 12f
    val topPad = max(insetTopDp + 46f, 64f) + 2f
    val arcGap = 32f
    val cellW = max(0f, (wDp - edge * 2f - arcGap) / 2f)
    val dualScale = cellW / 82f
    val dualR = 80f * dualScale
    val leftCx = edge + 81f * dualScale
    val leftCy = topPad + 88f * dualScale
    val rightCx = edge + cellW + arcGap + 1f * dualScale
    val rightCy = leftCy

    topArcsPath.reset()
    val leftRect = RectF(
      (leftCx - dualR) * d,
      (leftCy - dualR) * d,
      (leftCx + dualR) * d,
      (leftCy + dualR) * d,
    )
    topArcsPath.arcTo(leftRect, 180f, 90f, true)
    val rightRect = RectF(
      (rightCx - dualR) * d,
      (rightCy - dualR) * d,
      (rightCx + dualR) * d,
      (rightCy + dualR) * d,
    )
    topArcsPath.arcTo(rightRect, 0f, -90f, true)
    uiArcPaint.strokeWidth = UI_STROKE_DP * d

    // Horizontal zero ticks at the base of the two main gauges
    topTicksPath.reset()
    topTicksPath.moveTo((leftCx - dualR - 0.5f * dualScale) * d, leftCy * d)
    topTicksPath.lineTo((leftCx - dualR + 10f * dualScale) * d, leftCy * d)
    topTicksPath.moveTo((rightCx + dualR + 0.5f * dualScale) * d, rightCy * d)
    topTicksPath.lineTo((rightCx + dualR - 10f * dualScale) * d, rightCy * d)
    uiTickPaint.strokeWidth = UI_STROKE_DP * d

    // BottomTelemetryStrip geometry (RimTempArc + LinearGaugeBar)
    val smallScreen = hDp < 700f
    val rimR = if (smallScreen) 60f else 72f
    val stripBottom = max(insetBottomDp * 0.5f, if (smallScreen) 4f else 8f)
    val stripBottomPad = 10f
    val auxH = 16f
    val rimTopY = hDp - stripBottom - stripBottomPad - auxH - rimR
    val rimArcR = 35.5f * (rimR / 36f)
    val lineY = rimTopY + rimArcR
    val batX1 = edge + rimR + 8f
    val batX2 = wDp - edge - rimR - 8f

    bottomRimPath.reset()
    val blCx = edge + rimR
    val blRect = RectF(
      (blCx - rimArcR) * d,
      (rimTopY - rimArcR) * d,
      (blCx + rimArcR) * d,
      (rimTopY + rimArcR) * d,
    )
    bottomRimPath.arcTo(blRect, 180f, -90f, true)
    val brCx = wDp - edge - rimR
    val brRect = RectF(
      (brCx - rimArcR) * d,
      (rimTopY - rimArcR) * d,
      (brCx + rimArcR) * d,
      (rimTopY + rimArcR) * d,
    )
    bottomRimPath.arcTo(brRect, 0f, 90f, true)
    bottomRimPath.moveTo(batX1 * d, lineY * d)
    bottomRimPath.lineTo(batX2 * d, lineY * d)
    uiRimPaint.strokeWidth = UI_STROKE_DP * d

    // 5 UI buttons: top-left (38dp), top-right (38dp), board pill (134x37dp), bottom-left/right (54dp)
    val topBarY = max(insetTopDp, 8f)
    val topCy = topBarY + 19f
    val stripContentH = 4f + rimR + auxH + stripBottomPad
    val aboveStripBottom = stripContentH + stripBottom + 8f
    val btnBottom = aboveStripBottom - (54f - 48f) / 2f
    val botCy = hDp - btnBottom - 27f

    buttonsPath.reset()
    buttonsPath.addCircle(29f * d, topCy * d, 18.5f * d, Path.Direction.CW)
    buttonsPath.addCircle((wDp - 29f) * d, topCy * d, 18.5f * d, Path.Direction.CW)
    val pillW = 134f
    val pillH = 37f
    val pillRect = RectF(
      (wDp / 2f - pillW / 2f) * d,
      (topCy - pillH / 2f) * d,
      (wDp / 2f + pillW / 2f) * d,
      (topCy + pillH / 2f) * d,
    )
    buttonsPath.addRoundRect(pillRect, (pillH / 2f) * d, (pillH / 2f) * d, Path.Direction.CW)
    buttonsPath.addCircle(39f * d, botCy * d, 26.5f * d, Path.Direction.CW)
    buttonsPath.addCircle((wDp - 39f) * d, botCy * d, 26.5f * d, Path.Direction.CW)
    uiBtnPaint.strokeWidth = UI_STROKE_DP * d
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val w = width.toFloat()
    val h = height.toFloat()
    if (w <= 0f || h <= 0f) return

    val now = SystemClock.uptimeMillis()
    val tMs = max(0L, now - startTimeMs).toFloat()
    val exitElapsed = exitStartMs?.let { max(0L, now - it).toFloat() }

    val bgAlpha = if (exitElapsed == null) {
      1f
    } else {
      1f - easeInOutCubic(clamp01(exitElapsed / EXIT_BG_FADE_MS))
    }

    if (bgAlpha > 0.004f) {
      bgPaint.alpha = (bgAlpha * 255f).toInt()
      canvas.drawRect(0f, 0f, w, h, bgPaint)
      drawUiWireframe(canvas, w, h, tMs, bgAlpha)
    }

    drawLogo(canvas, w, h, tMs, exitElapsed)

    if (exitElapsed != null && !exitDispatched && exitElapsed >= max(EXIT_LOGO_MS, EXIT_BG_FADE_MS)) {
      exitDispatched = true
      val cb = onExitFinished
      onExitFinished = null
      post { cb?.invoke() }
    }
  }

  private fun drawUiWireframe(canvas: Canvas, w: Float, h: Float, tMs: Float, layerAlpha: Float) {
    val hudP = clamp01((tMs - (HOLD_MS + HUD_DELAY_MS)) / HUD_DUR_MS)
    if (hudP <= 0f || layerAlpha <= 0.004f) return

    val hudE = easeOutCubic(hudP)
    val maxR = hypot(w * 0.5f, h * 0.5f) * 1.08f
    val band = 0.24f
    val head = 0.22f + hudE * (0.88f + band)
    val tail = head - band

    val shader: Shader? = if (tail >= 1f) {
      null
    } else {
      val s0 = clamp01(tail)
      val s1 = clamp01(tail + band * 0.42f)
      val s2 = clamp01(tail + band * 0.78f)
      val s3 = clamp01(head)
      val s4 = clamp01(head + 0.03f)
      RadialGradient(
        w * 0.5f,
        h * 0.5f,
        max(maxR, 1f),
        intArrayOf(
          skeletonColor,
          SKY_COLOR,
          withAlpha(TEAL_COLOR, 0.95f),
          withAlpha(MINT_COLOR, 0.75f),
          withAlpha(MINT_COLOR, 0f),
        ),
        floatArrayOf(s0, s1, s2, s3, s4),
        Shader.TileMode.CLAMP,
      )
    }

    val alphaInt = (layerAlpha * 255f).toInt()
    for (p in arrayOf(uiArcPaint, uiTickPaint, uiRimPaint, uiBtnPaint)) {
      p.shader = shader
      p.color = skeletonColor
      p.alpha = alphaInt
    }

    canvas.drawPath(topArcsPath, uiArcPaint)
    canvas.drawPath(topTicksPath, uiTickPaint)
    canvas.drawPath(bottomRimPath, uiRimPaint)
    canvas.drawPath(buttonsPath, uiBtnPaint)
  }

  private fun drawLogo(canvas: Canvas, w: Float, h: Float, tMs: Float, exitElapsed: Float?) {
    val d = resources.displayMetrics.density
    val logoWidthPx = LOGO_WIDTH_DP * d
    val vbScale = logoWidthPx / VIEWBOX_W
    val logoHeightPx = VIEWBOX_H * vbScale
    val left = (w - logoWidthPx) * 0.5f
    val top = (h - logoHeightPx) * 0.5f

    canvas.save()
    canvas.translate(left, top)
    canvas.scale(vbScale, vbScale)

    // 1. Wordmark letters (RTL stagger in; fast stroke-erase out on exit)
    val lettersStart = HOLD_MS + SLIDE_MS * 0.22f
    val count = letters.size
    for (idx in 0 until count) {
      val orderIdx = if (RTL_ORDER) (count - 1 - idx) else idx
      val start = lettersStart + orderIdx * LETTER_STAGGER_MS
      val p = clamp01((tMs - start) / LETTER_DUR_MS)
      if (p <= 0f) continue

      val ep = easeOutCubic(p)
      val head = ep * (1f + TRAIL_WIDTH)
      val tail = head - TRAIL_WIDTH
      val letter = letters[idx]

      if (tail >= 1f) {
        if (exitElapsed != null) {
          // All letters erase simultaneously over EXIT_LOGO_MS so the eye opens onto the whole app.
          val lp = clamp01(exitElapsed / EXIT_LOGO_MS)
          if (lp <= 0f) {
            canvas.drawPath(letter.glyphPath, letterFillPaint)
            continue
          }
          if (lp >= 1f) continue

          val lep = easeInOutCubic(lp)
          val etw = min(0.65f, TRAIL_WIDTH)
          val cutPos = lep * (1f + etw) - etw
          val colorEnd = cutPos + etw

          canvas.save()
          canvas.clipPath(letter.glyphPath)
          if (colorEnd < 1f && letter.extractSegment(max(0f, colorEnd - 0.02f), 1f, segmentPath)) {
            letterStrokePaint.color = wordmarkColor
            canvas.drawPath(segmentPath, letterStrokePaint)
          }
          val stepSize = etw / TRAIL_STEPS
          for (s in 0 until TRAIL_STEPS) {
            val segS = cutPos + s * stepSize
            val segE = segS + stepSize + 0.015f
            if (letter.extractSegment(segS, segE, segmentPath)) {
              letterStrokePaint.color = trailColors[TRAIL_STEPS - 1 - s]
              canvas.drawPath(segmentPath, letterStrokePaint)
            }
          }
          canvas.restore()
          continue
        }
        canvas.drawPath(letter.glyphPath, letterFillPaint)
        continue
      }

      canvas.save()
      canvas.clipPath(letter.glyphPath)

      if (tail > 0f && letter.extractSegment(0f, min(1f, tail + 0.02f), segmentPath)) {
        letterStrokePaint.color = wordmarkColor
        canvas.drawPath(segmentPath, letterStrokePaint)
      }

      val stepSize = TRAIL_WIDTH / TRAIL_STEPS
      for (s in 0 until TRAIL_STEPS) {
        val segStart = tail + s * stepSize
        val segEnd = min(head, segStart + stepSize + 0.015f)
        if (letter.extractSegment(segStart, segEnd, segmentPath)) {
          letterStrokePaint.color = trailColors[s]
          canvas.drawPath(segmentPath, letterStrokePaint)
        }
      }

      canvas.restore()
    }

    // 2. Sygnet (slow drift + "wziuuuu" shimmer; fast stroke-erase along centerline on exit)
    val activeT = max(0f, tMs - HOLD_MS)
    val u = (activeT % FLOW_CYCLE_MS) / FLOW_CYCLE_MS
    val burstT = clamp01((u - FLOW_BURST_START) / (FLOW_BURST_END - FLOW_BURST_START))
    val burstE = smootherStep(burstT)
    val phase = FLOW_DRIFT_WEIGHT * u + (1f - FLOW_DRIFT_WEIGHT) * burstE
    sygnetMatrix.setTranslate(phase * 874.768f, phase * -259.9022f)
    sygnetShader.setLocalMatrix(sygnetMatrix)

    val slideT = clamp01((tMs - HOLD_MS) / SLIDE_MS)
    val slideE = easeInOutCubic(slideT)
    val tx = (1f - slideE) * 363.533f
    val ty = (1f - slideE) * 17.235f
    val sc = START_SYGNET_SCALE + (1f - START_SYGNET_SCALE) * slideE

    canvas.save()
    canvas.translate(tx, ty)
    canvas.translate(246.967f, 170.265f)
    canvas.scale(sc, sc)
    canvas.translate(-246.967f, -170.265f)

    if (exitElapsed != null) {
      // Sygnet erases simultaneously with all letters over EXIT_LOGO_MS.
      val sp = clamp01(exitElapsed / EXIT_LOGO_MS)
      if (sp <= 0f) {
        canvas.drawPath(sygnet.glyphPath, sygnetPaint)
      } else if (sp < 1f) {
        val ep = easeInOutCubic(sp)
        val tw = 0.45f
        val erasePos = ep * (1f + tw) - tw
        val colorHead = clamp01(erasePos + tw)

        canvas.save()
        canvas.clipPath(sygnet.glyphPath)
        if (colorHead < 1f && sygnet.extractSegment(max(0f, colorHead - 0.015f), 1f, segmentPath)) {
          canvas.drawPath(segmentPath, sygnetEraseBasePaint)
        }
        val stepSize = tw / TRAIL_STEPS
        for (s in 0 until TRAIL_STEPS) {
          val segS = erasePos + s * stepSize
          val segE = segS + stepSize + 0.015f
          if (sygnet.extractSegment(segS, segE, segmentPath)) {
            sygnetEraseTrailPaint.color = trailColors[TRAIL_STEPS - 1 - s]
            canvas.drawPath(segmentPath, sygnetEraseTrailPaint)
          }
        }
        canvas.restore()
      }
    } else {
      canvas.drawPath(sygnet.glyphPath, sygnetPaint)
    }

    canvas.restore()
    canvas.restore()
  }

  private fun clamp01(v: Float): Float = v.coerceIn(0f, 1f)

  private fun easeOutCubic(t: Float): Float = 1f - (1f - t).pow(3)

  private fun easeInOutCubic(t: Float): Float =
    if (t < 0.5f) 4f * t * t * t else 1f - (-2f * t + 2f).pow(3) / 2f

  private fun smootherStep(t: Float): Float = t * t * t * (t * (t * 6f - 15f) + 10f)

  private fun withAlpha(color: Int, alpha: Float): Int =
    Color.argb((alpha.coerceIn(0f, 1f) * 255f).toInt(), Color.red(color), Color.green(color), Color.blue(color))

  private fun sampleWordmarkRamp(t: Float): Int {
    val stops = floatArrayOf(0f, 0.36f, 0.72f, 1f)
    val colors = intArrayOf(wordmarkColor, SKY_COLOR, TEAL_COLOR, MINT_COLOR)
    for (i in 0 until stops.size - 1) {
      if (t <= stops[i + 1]) {
        val u = (t - stops[i]) / (stops[i + 1] - stops[i])
        return lerpColor(colors[i], colors[i + 1], u)
      }
    }
    return MINT_COLOR
  }

  private fun lerpColor(a: Int, b: Int, u: Float): Int {
    val r = (Color.red(a) + (Color.red(b) - Color.red(a)) * u).toInt()
    val g = (Color.green(a) + (Color.green(b) - Color.green(a)) * u).toInt()
    val bl = (Color.blue(a) + (Color.blue(b) - Color.blue(a)) * u).toInt()
    return Color.rgb(r, g, bl)
  }
}
