import UIKit

// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/splash/LaunchSplashView.kt
@MainActor
final class LaunchSplashView: UIView {
  private static let sygnet = vectorPath("M465.749 42.5L419.227 154.206H409.478L452.251 51.5H331.017C323.944 51.5 317.565 55.7576 314.854 62.29L226.039 276.223C217.026 297.933 186.308 298.031 177.155 276.38L112.986 124.57C106.976 110.351 86.8371 110.314 80.7734 124.511L41.8154 215.726H96.9727L86.9727 224.726H28.1846L72.4971 120.976C81.6793 99.4769 112.175 99.5336 121.276 121.066L185.445 272.876C191.489 287.174 211.774 287.109 217.727 272.772L306.542 58.8389C310.649 48.9472 320.306 42.5 331.017 42.5H465.749Z")

  private static let letters: [Letter] = [
    Letter(
      glyph: "M352.706 291L310.174 189.08H320.562L357.998 280.612L395.63 189.08H405.43L362.898 291H352.706Z",
      center: "M 314 185 L 358 291 L 402 185"
    ),
    Letter(
      glyph: "M486.328 292.96C479.141 292.96 472.477 291.588 466.336 288.844C460.194 285.969 454.837 282.115 450.264 277.28C445.821 272.315 442.293 266.631 439.68 260.228C437.197 253.695 435.956 246.835 435.956 239.648C435.956 229.979 438.112 221.224 442.424 213.384C446.736 205.544 452.681 199.272 460.26 194.568C467.838 189.733 476.332 187.316 485.74 187.316C495.409 187.316 503.968 189.733 511.416 194.568C518.864 199.403 524.744 205.805 529.056 213.776C533.498 221.616 535.72 230.24 535.72 239.648C535.72 240.432 535.72 241.216 535.72 242C535.72 242.784 535.654 243.437 535.524 243.96H446.148C446.67 251.669 448.826 258.66 452.616 264.932C456.405 271.204 461.24 276.169 467.12 279.828C473.13 283.356 479.664 285.12 486.72 285.12C493.776 285.12 500.44 283.291 506.712 279.632C512.984 275.973 517.361 271.269 519.844 265.52L528.468 267.872C526.508 272.707 523.372 277.019 519.06 280.808C514.878 284.597 509.913 287.603 504.164 289.824C498.545 291.915 492.6 292.96 486.328 292.96ZM445.756 236.316H526.312C525.789 228.345 523.698 221.289 520.04 215.148C516.381 209.007 511.546 204.172 505.536 200.644C499.656 197.116 493.122 195.352 485.936 195.352C478.749 195.352 472.216 197.116 466.336 200.644C460.456 204.172 455.686 209.007 452.028 215.148C448.369 221.289 446.278 228.345 445.756 236.316Z",
      center: "M 441 240 L 531 240 C 531 209 511 191 486 191 C 458 191 441 212 441 240 C 441 269 460 289 487 289 C 507 289 522 280 530 265"
    ),
    Letter(
      glyph: "M610.985 292.96C602.884 292.96 595.371 291.588 588.445 288.844C581.52 286.1 575.444 281.919 570.217 276.3L574.725 269.44C580.344 274.797 586.028 278.717 591.777 281.2C597.527 283.552 603.799 284.728 610.593 284.728C619.348 284.728 626.404 282.899 631.761 279.24C637.249 275.581 639.993 270.485 639.993 263.952C639.993 259.509 638.687 256.112 636.073 253.76C633.591 251.277 629.932 249.317 625.097 247.88C620.393 246.312 614.644 244.679 607.849 242.98C600.924 241.151 595.044 239.256 590.209 237.296C585.505 235.336 581.977 232.788 579.625 229.652C577.273 226.516 576.097 222.269 576.097 216.912C576.097 210.248 577.731 204.76 580.997 200.448C584.395 196.005 588.903 192.739 594.521 190.648C600.271 188.427 606.608 187.316 613.533 187.316C621.504 187.316 628.429 188.623 634.309 191.236C640.32 193.849 644.893 197.312 648.029 201.624L642.737 207.896C639.471 203.715 635.224 200.644 629.997 198.684C624.771 196.593 619.021 195.548 612.749 195.548C608.045 195.548 603.603 196.201 599.421 197.508C595.24 198.815 591.843 200.971 589.229 203.976C586.747 206.851 585.505 210.771 585.505 215.736C585.505 219.656 586.42 222.727 588.249 224.948C590.209 227.169 593.084 228.999 596.873 230.436C600.663 231.743 605.367 233.18 610.985 234.748C618.956 236.708 625.816 238.733 631.565 240.824C637.315 242.915 641.757 245.659 644.893 249.056C648.029 252.323 649.597 256.961 649.597 262.972C649.597 272.249 646.069 279.567 639.013 284.924C631.957 290.281 622.615 292.96 610.985 292.96Z",
      center: "M 647 205 C 638 195 625 191 612 191 C 591 191 581 202 581 216 C 581 232 595 236 613 240 C 634 245 645 251 645 264 C 645 280 631 289 611 289 C 594 289 581 283 571 271"
    ),
    Letter(
      glyph: "M737.506 292.96C730.45 292.96 723.852 291.588 717.71 288.844C711.569 285.969 706.212 282.115 701.638 277.28C697.065 272.315 693.472 266.631 690.858 260.228C688.376 253.825 687.134 246.965 687.134 239.648C687.134 229.848 689.29 221.028 693.602 213.188C697.914 205.348 703.86 199.076 711.438 194.372C719.017 189.668 727.641 187.316 737.31 187.316C746.588 187.316 754.754 189.472 761.81 193.784C768.866 197.965 774.158 203.715 777.686 211.032L768.082 214.168C765.077 208.549 760.765 204.172 755.146 201.036C749.658 197.769 743.582 196.136 736.918 196.136C729.47 196.136 722.741 198.031 716.73 201.82C710.72 205.609 705.885 210.836 702.226 217.5C698.698 224.033 696.934 231.416 696.934 239.648C696.934 247.749 698.764 255.197 702.422 261.992C706.081 268.787 710.916 274.209 716.926 278.26C723.068 282.18 729.797 284.14 737.114 284.14C741.818 284.14 746.392 283.291 750.834 281.592C755.408 279.763 759.328 277.411 762.594 274.536C765.992 271.661 768.213 268.591 769.258 265.324L778.862 268.068C777.164 272.903 774.224 277.215 770.042 281.004C765.861 284.663 760.961 287.603 755.342 289.824C749.854 291.915 743.909 292.96 737.506 292.96Z",
      center: "M 776 213 C 766 199 753 191 737 191 C 710 191 692 212 692 240 C 692 268 710 289 737 289 C 755 289 769 281 776 265"
    ),
    Letter(
      glyph: "M814.127 261.6C814.127 255.459 815.956 250.167 819.615 245.724C823.274 241.151 828.304 237.623 834.707 235.14C841.11 232.527 848.492 231.22 856.855 231.22C862.082 231.22 867.504 231.677 873.123 232.592C878.742 233.507 883.772 234.748 888.215 236.316V226.712C888.215 217.304 885.471 209.791 879.983 204.172C874.626 198.553 867.178 195.744 857.639 195.744C852.543 195.744 847.251 196.789 841.763 198.88C836.275 200.971 830.656 203.976 824.907 207.896L820.791 200.84C827.455 196.397 833.858 193.065 839.999 190.844C846.271 188.492 852.478 187.316 858.619 187.316C870.771 187.316 880.375 190.909 887.431 198.096C894.487 205.283 898.015 215.083 898.015 227.496V278.064C898.015 279.632 898.342 280.808 898.995 281.592C899.779 282.376 900.89 282.833 902.327 282.964V291C901.151 291.131 900.171 291.196 899.387 291.196C898.603 291.196 897.95 291.196 897.427 291.196C894.944 290.804 892.984 289.759 891.547 288.06C890.24 286.361 889.522 284.467 889.391 282.376V274.34C884.687 280.22 878.611 284.793 871.163 288.06C863.846 291.327 856.136 292.96 848.035 292.96C841.632 292.96 835.818 291.588 830.591 288.844C825.495 286.1 821.444 282.376 818.439 277.672C815.564 272.837 814.127 267.48 814.127 261.6ZM884.295 270.028C885.602 268.329 886.582 266.696 887.235 265.128C887.888 263.56 888.215 262.123 888.215 260.816V243.96C883.511 242.131 878.611 240.759 873.515 239.844C868.419 238.929 863.192 238.472 857.835 238.472C847.643 238.472 839.346 240.497 832.943 244.548C826.671 248.599 823.535 254.087 823.535 261.012C823.535 265.324 824.646 269.309 826.867 272.968C829.088 276.627 832.159 279.567 836.079 281.788C840.13 284.009 844.768 285.12 849.995 285.12C857.312 285.12 864.042 283.748 870.183 281.004C876.455 278.129 881.159 274.471 884.295 270.028Z",
      center: "M 821 205 C 835 195 848 191 859 191 C 881 191 893 206 893 228 L 893 263 C 885 279 870 289 850 289 C 831 289 819 277 819 261 C 819 245 833 235 857 235 C 871 235 883 237 893 241 L 893 284 C 893 287 898 288 905 288"
    ),
    Letter(
      glyph: "M999.172 292.96C990.418 292.96 982.578 290.673 975.652 286.1C968.858 281.396 963.37 275.712 959.188 269.048V332.748H949.388V189.08H958.404V209.464C962.586 202.931 968.139 197.639 975.064 193.588C981.99 189.407 989.307 187.316 997.016 187.316C1004.2 187.316 1010.74 188.819 1016.62 191.824C1022.5 194.699 1027.59 198.684 1031.9 203.78C1036.35 208.745 1039.74 214.364 1042.1 220.636C1044.58 226.908 1045.82 233.441 1045.82 240.236C1045.82 249.644 1043.86 258.399 1039.94 266.5C1036.02 274.471 1030.53 280.873 1023.48 285.708C1016.55 290.543 1008.45 292.96 999.172 292.96ZM996.82 284.14C1002.83 284.14 1008.19 282.899 1012.89 280.416C1017.73 277.933 1021.84 274.601 1025.24 270.42C1028.64 266.239 1031.25 261.535 1033.08 256.308C1034.91 251.081 1035.82 245.724 1035.82 240.236C1035.82 234.356 1034.78 228.803 1032.69 223.576C1030.6 218.219 1027.66 213.515 1023.87 209.464C1020.21 205.413 1015.9 202.212 1010.93 199.86C1006.1 197.377 1000.81 196.136 995.056 196.136C991.528 196.136 987.739 196.855 983.688 198.292C979.768 199.729 975.979 201.755 972.32 204.368C968.792 206.981 965.852 209.987 963.5 213.384C961.148 216.651 959.711 220.048 959.188 223.576V257.092C961.54 262.057 964.546 266.631 968.204 270.812C971.994 274.863 976.371 278.129 981.336 280.612C986.302 282.964 991.463 284.14 996.82 284.14Z",
      center: "M 954 186 L 954 335 M 954 220 C 963 201 978 191 996 191 C 1022 191 1041 212 1041 240 C 1041 268 1022 289 997 289 C 979 289 964 279 954 261"
    ),
    Letter(
      glyph: "M1134.28 292.96C1127.09 292.96 1120.43 291.588 1114.28 288.844C1108.14 285.969 1102.79 282.115 1098.21 277.28C1093.77 272.315 1090.24 266.631 1087.63 260.228C1085.15 253.695 1083.9 246.835 1083.9 239.648C1083.9 229.979 1086.06 221.224 1090.37 213.384C1094.68 205.544 1100.63 199.272 1108.21 194.568C1115.79 189.733 1124.28 187.316 1133.69 187.316C1143.36 187.316 1151.92 189.733 1159.36 194.568C1166.81 199.403 1172.69 205.805 1177 213.776C1181.45 221.616 1183.67 230.24 1183.67 239.648C1183.67 240.432 1183.67 241.216 1183.67 242C1183.67 242.784 1183.6 243.437 1183.47 243.96H1094.1C1094.62 251.669 1096.77 258.66 1100.56 264.932C1104.35 271.204 1109.19 276.169 1115.07 279.828C1121.08 283.356 1127.61 285.12 1134.67 285.12C1141.72 285.12 1148.39 283.291 1154.66 279.632C1160.93 275.973 1165.31 271.269 1167.79 265.52L1176.42 267.872C1174.46 272.707 1171.32 277.019 1167.01 280.808C1162.83 284.597 1157.86 287.603 1152.11 289.824C1146.49 291.915 1140.55 292.96 1134.28 292.96ZM1093.7 236.316H1174.26C1173.74 228.345 1171.65 221.289 1167.99 215.148C1164.33 209.007 1159.49 204.172 1153.48 200.644C1147.6 197.116 1141.07 195.352 1133.88 195.352C1126.7 195.352 1120.16 197.116 1114.28 200.644C1108.4 204.172 1103.63 209.007 1099.98 215.148C1096.32 221.289 1094.23 228.345 1093.7 236.316Z",
      center: "M 1089 240 L 1179 240 C 1179 209 1159 191 1134 191 C 1106 191 1089 212 1089 240 C 1089 269 1108 289 1135 289 C 1155 289 1170 280 1178 265"
    ),
  ]

  private static let slideMs: CGFloat = 460
  private static let logoWidth: CGFloat = 260
  private static let startSygnetScale: CGFloat = 1.35
  private static let letterStaggerMs: CGFloat = 60
  private static let letterDurationMs: CGFloat = 640
  private static let trailWidth: CGFloat = 0.50
  private static let trailSteps = 16
  private static let flowCycleMs: CGFloat = 2200
  private static let flowStartMs: CGFloat = 650
  private static let flowSpeedVariation: CGFloat = 0.62
  private static let hudTrailWidth: CGFloat = 0.55
  private static let hudTrailSteps = 32
  private static let hudGlowOpacity: CGFloat = 0.15
  private static let sygnetGlowOpacity: CGFloat = 0.25
  private static let glowRadius: CGFloat = 16
  private static let gaugeHalfway: CGFloat = 0.5 / 1.255
  private static let exitFadeMs: TimeInterval = 1000
  private static let uiStroke: CGFloat = 1.4
  private static let viewBox = CGSize(width: 1221, height: 375)

  private static let darkBackground = RGB(0x111827)
  private static let darkWordmark = RGB(0xF8FAFC)
  private static let darkSkeleton = RGB(0x243044)
  private static let lightBackground = RGB(0xFFFFFF)
  private static let lightWordmark = RGB(0x0F172A)
  private static let lightSkeleton = RGB(0xD9E1E8)
  private static let sky = RGB(0x38BDF8)
  private static let teal = RGB(0x14B8A6)
  private static let mint = RGB(0x09FCE1)

  private static let gradientDelta = CGPoint(x: 874.768, y: -259.9022)
  private static let gradientSpace = CGColorSpace(name: CGColorSpace.sRGB)!
  private static let sygnetGradient = gradient([sky.color(), teal.color(), mint.color(), teal.color(), sky.color()])
  private static let glowGradient = gradient([sky.color(alpha: 0), teal.color(), mint.color(), teal.color(), sky.color(alpha: 0)])

  private var displayLink: CADisplayLink?
  private var startTime: CFTimeInterval = 0
  private var wordmark = lightWordmark
  private var skeleton = lightSkeleton
  private var trailColors: [CGColor] = []
  private var hudTrailColors: [CGColor] = []
  private var hudStrokes: [HudStroke] = []
  private var hudOutline = CGMutablePath()
  private var hudMirror = CGAffineTransform.identity
  private var hudBounds = CGRect.zero
  private var hudInsets = UIEdgeInsets.zero

  override func didMoveToWindow() {
    super.didMoveToWindow()
    displayLink?.invalidate()
    displayLink = nil
    guard let window else { return }

    configurePalette(dark: window.traitCollection.userInterfaceStyle == .dark)
    startTime = CACurrentMediaTime()
    let link = CADisplayLink(target: self, selector: #selector(drawFrame))
    link.add(to: .main, forMode: .common)
    displayLink = link
    setNeedsDisplay()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    rebuildUiGeometry()
  }

  override func safeAreaInsetsDidChange() {
    super.safeAreaInsetsDidChange()
    rebuildUiGeometry()
  }

  // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/splash/LaunchSplashView.kt `startExit`
  func startExit() {
    isUserInteractionEnabled = false
    let fade = UIViewPropertyAnimator(
      duration: Self.exitFadeMs / 1000,
      controlPoint1: CGPoint(x: 1.0 / 3, y: 2.0 / 3),
      controlPoint2: CGPoint(x: 2.0 / 3, y: 1)
    ) { self.alpha = 0 }
    fade.addCompletion { _ in self.removeFromSuperview() }
    fade.startAnimation()
  }

  @objc private func drawFrame() {
    setNeedsDisplay()
  }

  private func configurePalette(dark: Bool) {
    backgroundColor = UIColor(cgColor: (dark ? Self.darkBackground : Self.lightBackground).color())
    wordmark = dark ? Self.darkWordmark : Self.lightWordmark
    skeleton = dark ? Self.darkSkeleton : Self.lightSkeleton
    trailColors = (1...Self.trailSteps).map {
      let t = CGFloat($0) / CGFloat(Self.trailSteps)
      return ramp(t, stops: [0, 0.36, 0.72, 1], colors: [wordmark, Self.sky, Self.teal, Self.mint])
    }
    hudTrailColors = (1...Self.hudTrailSteps).map {
      let t = CGFloat($0) / CGFloat(Self.hudTrailSteps)
      return ramp(t, stops: [0, 0.2, 0.6, 0.84, 1], colors: [skeleton, Self.sky, Self.teal, Self.mint, Self.darkWordmark])
    }
  }

  override func draw(_ rect: CGRect) {
    guard let context = UIGraphicsGetCurrentContext(), !bounds.isEmpty else { return }
    let motionMs = (CACurrentMediaTime() - startTime) * 1000
    drawUiWireframe(context, motionMs: motionMs)
    drawLogo(context, motionMs: motionMs)
  }

  // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/splash/LaunchSplashView.kt `rebuildUiGeometry`
  private func rebuildUiGeometry() {
    let w = bounds.width
    let h = bounds.height
    let insets = safeAreaInsets
    guard w > 0, h > 0, bounds != hudBounds || insets != hudInsets else { return }
    hudBounds = bounds
    hudInsets = insets
    let edge: CGFloat = 12
    let halfWidth = w * 0.5

    let cellWidth = max(0, (w - edge * 2 - 32) / 2)
    let gaugeScale = cellWidth / 82
    let gaugeRadius = 80 * gaugeScale
    let gaugeX = w - edge - cellWidth + gaugeScale
    let gaugeY = max(insets.top + 46, 64) + 2 + 88 * gaugeScale
    let gaugePath = CGMutablePath()
    gaugePath.addArc(center: CGPoint(x: gaugeX, y: gaugeY), radius: gaugeRadius, startAngle: -.pi / 2, endAngle: 0, clockwise: false)
    gaugePath.addLine(to: CGPoint(x: gaugeX + gaugeRadius - 10 * gaugeScale, y: gaugeY))
    let gauge = HudStroke(gaugePath)

    let smallScreen = h < 700
    let rimRadius: CGFloat = smallScreen ? 60 : 72
    let stripBottom = max(insets.bottom * 0.5, smallScreen ? 4 : 8)
    let rimY = h - stripBottom - 26 - rimRadius
    let rimX = w - edge - rimRadius
    let rimArcRadius = 35.5 * (rimRadius / 36)
    let batteryY = rimY + rimArcRadius
    let batteryEndX = max(halfWidth, rimX - 8)
    let buttonX = w - 39
    let buttonY = h - (rimRadius + stripBottom + 35) - 27
    let buttonRadius: CGFloat = 26.5
    let lowerPath = CGMutablePath()
    lowerPath.move(to: CGPoint(x: halfWidth, y: batteryY))
    lowerPath.addLine(to: CGPoint(x: rimX, y: batteryY))
    lowerPath.addArc(center: CGPoint(x: rimX, y: rimY), radius: rimArcRadius, startAngle: .pi / 2, endAngle: 0, clockwise: true)
    let rimEnd = MeasuredPath(lowerPath).length
    lowerPath.addQuadCurve(
      to: CGPoint(x: buttonX + buttonRadius, y: buttonY),
      control: CGPoint(x: rimX + rimArcRadius, y: (rimY + buttonY) * 0.5)
    )
    let buttonStart = MeasuredPath(lowerPath).length
    Self.addButtonCircle(to: lowerPath, center: CGPoint(x: buttonX, y: buttonY), radius: buttonRadius, angle: 0)
    let lowerMeasure = MeasuredPath(lowerPath)
    let lower = HudStroke(lowerMeasure, graySegments: [
      (0, batteryEndX - halfWidth), (rimX - halfWidth, rimEnd), (buttonStart, lowerMeasure.length),
    ])

    let upperButton = CGMutablePath()
    Self.addButtonCircle(
      to: upperButton,
      center: CGPoint(x: w - 29, y: max(insets.top, 8) + 19),
      radius: 18.5,
      angle: .pi / 2
    )
    hudStrokes = [lower, gauge, HudStroke(upperButton)]
    hudMirror = CGAffineTransform(a: -1, b: 0, c: 0, d: 1, tx: w, ty: 0)
    hudOutline = CGMutablePath()
    for stroke in hudStrokes {
      let outline = stroke.outline(through: stroke.measure.length)
      hudOutline.addPath(outline)
      hudOutline.addPath(outline, transform: hudMirror)
    }
  }

  private static func addButtonCircle(to path: CGMutablePath, center: CGPoint, radius: CGFloat, angle: CGFloat) {
    path.addArc(center: center, radius: radius, startAngle: angle, endAngle: angle - .pi, clockwise: true)
    path.addArc(center: center, radius: radius, startAngle: angle - .pi, endAngle: angle - 2 * .pi, clockwise: true)
  }

  // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/splash/LaunchSplashView.kt `drawUiWireframe`
  private func drawUiWireframe(_ context: CGContext, motionMs: CGFloat) {
    let durationMs = Self.letterDurationMs + CGFloat(Self.letters.count - 1) * Self.letterStaggerMs
    let progress = clamp01(motionMs / durationMs)
    guard progress > 0 else { return }
    if progress >= 1 {
      stroke(context, hudOutline, color: skeleton.color(), width: Self.uiStroke)
      return
    }

    let upperProgress = clamp01((progress - Self.gaugeHalfway) / (1 - Self.gaugeHalfway))
    let edges = hudStrokes.indices.map { brushEdge($0 == 2 ? upperProgress : progress) }
    let outline = CGMutablePath()
    for (hudStroke, edge) in zip(hudStrokes, edges) {
      let segment = hudStroke.outline(through: (edge + 0.004) * hudStroke.measure.length)
      outline.addPath(segment)
      outline.addPath(segment, transform: hudMirror)
    }
    stroke(context, outline, color: skeleton.color(), width: Self.uiStroke)

    for (hudStroke, edge) in zip(hudStrokes, edges) {
      context.saveGState()
      context.setShadow(offset: .zero, blur: Self.glowRadius, color: Self.sky.color(alpha: Self.hudGlowOpacity * 0.1))
      drawHudSegment(context, hudStroke, edge + Self.hudTrailWidth * 0.20, edge + Self.hudTrailWidth * 0.62,
                     color: Self.sky.color(alpha: Self.hudGlowOpacity * 0.05), width: 7, cap: .round)
      context.setShadow(offset: .zero, blur: Self.glowRadius, color: Self.mint.color(alpha: Self.hudGlowOpacity))
      drawHudSegment(context, hudStroke, edge + Self.hudTrailWidth * 0.56, edge + Self.hudTrailWidth * 0.92,
                     color: Self.mint.color(alpha: Self.hudGlowOpacity * 0.55), width: 7, cap: .round)
      context.restoreGState()
    }

    let step = Self.hudTrailWidth / CGFloat(Self.hudTrailSteps)
    for (index, color) in hudTrailColors.enumerated() {
      for (strokeIndex, hudStroke) in hudStrokes.enumerated() {
        if strokeIndex == 2 && upperProgress <= 0 { continue }
        let start = edges[strokeIndex] + CGFloat(index) * step
        drawHudSegment(context, hudStroke, start, start + step + 0.002, color: color, width: Self.uiStroke)
      }
    }
  }

  private func brushEdge(_ progress: CGFloat) -> CGFloat {
    1.255 * progress + (Self.hudTrailWidth - 0.255) * clamp01((progress - 0.8) / 0.2) - Self.hudTrailWidth
  }

  private func drawHudSegment(_ context: CGContext, _ hudStroke: HudStroke, _ start: CGFloat, _ end: CGFloat,
                              color: CGColor, width: CGFloat, cap: CGLineCap = .butt) {
    guard end > 0, start < 1 else { return }
    let segment = hudStroke.measure.segment(from: start, to: end)
    let symmetric = CGMutablePath()
    symmetric.addPath(segment)
    symmetric.addPath(segment, transform: hudMirror)
    stroke(context, symmetric, color: color, width: width, cap: cap)
  }

  // @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/splash/LaunchSplashView.kt `drawLogo`
  private func drawLogo(_ context: CGContext, motionMs: CGFloat) {
    let scale = Self.logoWidth / Self.viewBox.width
    context.saveGState()
    context.translateBy(x: (bounds.width - Self.logoWidth) * 0.5, y: (bounds.height - Self.viewBox.height * scale) * 0.5)
    context.scaleBy(x: scale, y: scale)

    for (index, letter) in Self.letters.enumerated() {
      let startMs = CGFloat(Self.letters.count - 1 - index) * Self.letterStaggerMs
      let progress = clamp01((motionMs - startMs) / Self.letterDurationMs)
      guard progress > 0 else { continue }

      let head = easeOutCubic(progress) * (1 + Self.trailWidth)
      let tail = head - Self.trailWidth
      if tail >= 1 {
        context.setFillColor(wordmark.color())
        context.addPath(letter.glyph)
        context.fillPath()
        continue
      }

      let glow = letter.center.segment(from: tail + Self.trailWidth * 0.72, to: head, minimumLength: 0.4)
      context.saveGState()
      context.setShadow(offset: .zero, blur: Self.glowRadius, color: Self.mint.color(alpha: Self.hudGlowOpacity))
      stroke(context, glow, color: Self.teal.color(alpha: Self.hudGlowOpacity), width: 9, cap: .round)
      context.restoreGState()

      context.saveGState()
      context.addPath(letter.glyph)
      context.clip()
      if tail > 0 {
        let painted = letter.center.segment(from: 0, to: min(1, tail + 0.02), minimumLength: 0.4)
        stroke(context, painted, color: wordmark.color(), width: 26, cap: .round)
      }
      let stepSize = Self.trailWidth / CGFloat(Self.trailSteps)
      for (index, color) in trailColors.enumerated() {
        let start = tail + CGFloat(index) * stepSize
        let end = min(head, start + stepSize + 0.015)
        let segment = letter.center.segment(from: start, to: end, minimumLength: 0.4)
        stroke(context, segment, color: color, width: 26, cap: .round)
      }
      context.restoreGState()
    }

    let slide = smootherStep(clamp01(motionMs / Self.slideMs))
    let sygnetScale = Self.startSygnetScale + (1 - Self.startSygnetScale) * slide
    context.translateBy(x: (1 - slide) * 363.533 + 246.967, y: (1 - slide) * 17.235 + 170.265)
    context.scaleBy(x: sygnetScale, y: sygnetScale)
    context.translateBy(x: -246.967, y: -170.265)

    let flowMs = max(0, motionMs - Self.flowStartMs)
    let u = flowMs.truncatingRemainder(dividingBy: Self.flowCycleMs) / Self.flowCycleMs
    let turn = 2 * CGFloat.pi
    let phase = u - Self.flowSpeedVariation * sin(turn * u) / turn
    context.saveGState()
    context.setShadow(offset: .zero, blur: Self.glowRadius * sygnetScale, color: Self.mint.color(alpha: Self.sygnetGlowOpacity))
    context.setAlpha(Self.sygnetGlowOpacity)
    context.beginTransparencyLayer(auxiliaryInfo: nil)
    drawSygnetGradient(context, gradient: Self.glowGradient, phase: phase)
    context.endTransparencyLayer()
    context.restoreGState()
    drawSygnetGradient(context, gradient: Self.sygnetGradient, phase: phase)
    context.restoreGState()
  }

  private func drawSygnetGradient(_ context: CGContext, gradient: CGGradient, phase: CGFloat) {
    context.saveGState()
    context.addPath(Self.sygnet)
    context.clip()
    let delta = Self.gradientDelta
    for repeatIndex in -2...0 {
      let offset = phase + CGFloat(repeatIndex)
      let start = CGPoint(x: 35 + offset * delta.x, y: 222 + offset * delta.y)
      let end = CGPoint(x: start.x + delta.x, y: start.y + delta.y)
      context.drawLinearGradient(gradient, start: start, end: end, options: [])
    }
    context.restoreGState()
  }

  private static func gradient(_ colors: [CGColor]) -> CGGradient {
    CGGradient(colorsSpace: gradientSpace, colors: colors as CFArray, locations: [0, 0.38, 0.50, 0.75, 1])!
  }

  private func stroke(_ context: CGContext, _ path: CGPath, color: CGColor, width: CGFloat, cap: CGLineCap = .butt) {
    guard !path.isEmpty else { return }
    context.setStrokeColor(color)
    context.setLineWidth(width)
    context.setLineCap(cap)
    context.setLineJoin(cap == .round ? .round : .miter)
    context.addPath(path)
    context.strokePath()
  }

  private func clamp01(_ value: CGFloat) -> CGFloat {
    min(1, max(0, value))
  }

  private func easeOutCubic(_ t: CGFloat) -> CGFloat {
    1 - pow(1 - t, 3)
  }

  private func smootherStep(_ t: CGFloat) -> CGFloat {
    t * t * t * (t * (t * 6 - 15) + 10)
  }

  private func ramp(_ t: CGFloat, stops: [CGFloat], colors: [RGB]) -> CGColor {
    for index in 1..<stops.count where t <= stops[index] {
      let u = (t - stops[index - 1]) / (stops[index] - stops[index - 1])
      return colors[index - 1].mixed(with: colors[index], fraction: u).color()
    }
    return colors[colors.count - 1].color()
  }
}

private struct RGB {
  let red: CGFloat
  let green: CGFloat
  let blue: CGFloat

  init(_ hex: UInt32) {
    self.init(CGFloat((hex >> 16) & 255), CGFloat((hex >> 8) & 255), CGFloat(hex & 255))
  }

  private init(_ red: CGFloat, _ green: CGFloat, _ blue: CGFloat) {
    self.red = red
    self.green = green
    self.blue = blue
  }

  func color(alpha: CGFloat = 1) -> CGColor {
    CGColor(srgbRed: red / 255, green: green / 255, blue: blue / 255, alpha: alpha)
  }

  func mixed(with other: RGB, fraction: CGFloat) -> RGB {
    RGB(
      floor(red + (other.red - red) * fraction),
      floor(green + (other.green - green) * fraction),
      floor(blue + (other.blue - blue) * fraction)
    )
  }
}

private struct Letter {
  let glyph: CGPath
  let center: MeasuredPath

  init(glyph: String, center: String) {
    self.glyph = vectorPath(glyph)
    self.center = MeasuredPath(vectorPath(center))
  }
}

private func vectorPath(_ data: String) -> CGPath {
  let path = CGMutablePath()
  let commands = data.split(whereSeparator: { $0.isLetter })
  let verbs = data.filter(\.isLetter)
  var arguments = commands.makeIterator()
  for verb in verbs {
    if verb == "Z" {
      path.closeSubpath()
      continue
    }
    let values = arguments.next()!.split(separator: " ").map { CGFloat(Double($0)!) }
    switch verb {
    case "M": path.move(to: CGPoint(x: values[0], y: values[1]))
    case "L": path.addLine(to: CGPoint(x: values[0], y: values[1]))
    case "H": path.addLine(to: CGPoint(x: values[0], y: path.currentPoint.y))
    case "V": path.addLine(to: CGPoint(x: path.currentPoint.x, y: values[0]))
    case "C":
      path.addCurve(to: CGPoint(x: values[4], y: values[5]), control1: CGPoint(x: values[0], y: values[1]), control2: CGPoint(x: values[2], y: values[3]))
    default: preconditionFailure("Unsupported splash path command: \(verb)")
    }
  }
  return path
}

private struct HudStroke {
  let measure: MeasuredPath
  let graySegments: [(CGFloat, CGFloat)]

  init(_ path: CGPath) {
    let measure = MeasuredPath(path)
    self.init(measure, graySegments: [(0, measure.length)])
  }

  init(_ measure: MeasuredPath, graySegments: [(CGFloat, CGFloat)]) {
    self.measure = measure
    self.graySegments = graySegments
  }

  func outline(through distance: CGFloat) -> CGPath {
    let path = CGMutablePath()
    for (start, end) in graySegments {
      measure.append(from: start, to: min(distance, end), into: path)
    }
    return path
  }
}

private struct MeasuredPath {
  private struct Contour {
    let points: [CGPoint]
    let distances: [CGFloat]

    init(_ points: [CGPoint]) {
      self.points = points
      var distances: [CGFloat] = [0]
      for (a, b) in zip(points, points.dropFirst()) {
        distances.append(distances.last! + hypot(b.x - a.x, b.y - a.y))
      }
      self.distances = distances
    }

    var length: CGFloat { distances.last! }

    func append(from start: CGFloat, to end: CGFloat, into path: CGMutablePath) {
      let first = lowerBound(start)
      let last = lowerBound(end)
      path.move(to: point(at: start, index: first))
      if first < last {
        for index in first..<last where distances[index] > start {
          path.addLine(to: points[index])
        }
      }
      path.addLine(to: point(at: end, index: last))
    }

    private func lowerBound(_ distance: CGFloat) -> Int {
      var low = 0
      var high = distances.count - 1
      while low < high {
        let middle = (low + high) / 2
        if distances[middle] < distance {
          low = middle + 1
        } else {
          high = middle
        }
      }
      return low
    }

    private func point(at distance: CGFloat, index: Int) -> CGPoint {
      guard index > 0, distance < distances[index] else { return points[index] }
      let fraction = (distance - distances[index - 1]) / (distances[index] - distances[index - 1])
      let a = points[index - 1]
      let b = points[index]
      return CGPoint(x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction)
    }
  }

  private let contours: [Contour]
  let length: CGFloat

  init(_ path: CGPath) {
    var contours: [Contour] = []
    var points: [CGPoint] = []
    path.applyWithBlock { pointer in
      let element = pointer.pointee
      switch element.type {
      case .moveToPoint:
        if points.count > 1 { contours.append(Contour(points)) }
        points = [element.points[0]]
      case .addLineToPoint:
        points.append(element.points[0])
      case .addQuadCurveToPoint:
        let start = points.last!
        let control = element.points[0]
        let end = element.points[1]
        for step in 1...32 {
          let t = CGFloat(step) / 32
          let u = 1 - t
          points.append(CGPoint(
            x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
            y: u * u * start.y + 2 * u * t * control.y + t * t * end.y
          ))
        }
      case .addCurveToPoint:
        let start = points.last!
        let first = element.points[0]
        let second = element.points[1]
        let end = element.points[2]
        for step in 1...32 {
          let t = CGFloat(step) / 32
          let u = 1 - t
          points.append(CGPoint(
            x: u * u * u * start.x + 3 * u * u * t * first.x + 3 * u * t * t * second.x + t * t * t * end.x,
            y: u * u * u * start.y + 3 * u * u * t * first.y + 3 * u * t * t * second.y + t * t * t * end.y
          ))
        }
      case .closeSubpath:
        if let first = points.first { points.append(first) }
      @unknown default:
        break
      }
    }
    if points.count > 1 { contours.append(Contour(points)) }
    self.contours = contours
    length = contours.reduce(0) { $0 + $1.length }
  }

  func segment(from start: CGFloat, to end: CGFloat, minimumLength: CGFloat = 0) -> CGPath {
    let path = CGMutablePath()
    let startDistance = min(1, max(0, start)) * length
    let endDistance = min(1, max(0, end)) * length
    if endDistance - startDistance > minimumLength {
      append(from: startDistance, to: endDistance, into: path, minimumLength: minimumLength / 2)
    }
    return path
  }

  func append(from start: CGFloat, to end: CGFloat, into path: CGMutablePath, minimumLength: CGFloat = 0) {
    var offset: CGFloat = 0
    for contour in contours {
      let localStart = max(0, start - offset)
      let localEnd = min(contour.length, end - offset)
      if localEnd - localStart > minimumLength {
        contour.append(from: localStart, to: localEnd, into: path)
      }
      offset += contour.length
    }
  }
}
