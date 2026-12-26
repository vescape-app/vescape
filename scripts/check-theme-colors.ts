import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const fixedDarkUses: Record<string, number> = {
  'src/components/charts/LinearGaugeBar.tsx': 1,
  'src/components/charts/SparklineLayer.tsx': 1,
  'src/components/charts/line/ScrubLayer.tsx': 3,
  'src/modules/board/components/DualGaugePair.tsx': 1,
  'src/modules/board/components/FootpadIndicator.tsx': 3,
  'src/modules/board/components/RimTempArc.tsx': 1,
  'src/modules/board/components/metricDetailData.ts': 1,
  'src/modules/board/constants/telemetry.ts': 1,
  'src/modules/board/constants/telemetryThresholds.ts': 1,
  'src/modules/diagnostics/components/DevBadge.tsx': 8,
  'src/modules/ride-together/lib/riderColor.ts': 1,
  'src/modules/history/components/RouteSparkline.tsx': 1,
  'src/modules/history/hooks/useHistoryChartData.ts': 1,
  'src/modules/history/lib/metricColorScale.ts': 1,
  'src/modules/map/constants/mapStyles.ts': 2,
  'src/modules/map/constants/satelliteDarkMapStyle.ts': 1,
  'src/screens/main/map/RouteZoomFocus.tsx': 3,
}

const fixedMapStyleFiles = new Set([
  'src/modules/map/constants/oneDarkBaseLayers.ts',
  'src/modules/map/constants/oneDarkOverlayLayers.ts',
  'src/modules/map/constants/satelliteDarkLayers.ts',
  'src/modules/map/constants/satelliteDarkMapStyle.ts',
])

const surfaceComponentFiles = new Set([
  'src/constants/theme.ts',
  'src/components/controls/surface.tsx',
])

const directControlForegroundUses: Record<string, number> = {
  'src/app/settings/components/theme.tsx': 4,
  'src/components/controls/PillSelector.tsx': 2,
  'src/components/controls/RadioIndicator.tsx': 1,
  'src/components/controls/SegmentedToggle.tsx': 2,
  'src/components/controls/Switch.tsx': 3,
  'src/components/controls/pillSelectorShared.ts': 4,
  'src/components/forms/DateField.tsx': 1,
  'src/components/forms/DropdownOptionList.tsx': 1,
  'src/components/forms/Input.tsx': 2,
  'src/components/forms/SearchInput.tsx': 2,
  'src/components/widgets/SelectWidget.tsx': 5,
  'src/components/widgets/StepperWidget.tsx': 2,
  'src/modules/board/components/BoardAppearanceEditorSheet.tsx': 2,
  'src/modules/board/components/BoardConfigFieldEditor.tsx': 4,
  'src/modules/board/components/BoardPill.tsx': 1,
  'src/modules/board/components/BrandPills.tsx': 1,
  'src/modules/board/components/FloatingBar.tsx': 3,
  'src/modules/diagnostics/DiagnosticErrorBoundary.tsx': 1,
  'src/modules/history/components/HistoryMetricTabs.tsx': 2,
  'src/modules/map-points/components/MapTargetSheetHost.tsx': 2,
  'src/modules/profile/components/CountryPicker.tsx': 3,
  'src/modules/ride-together/components/BroadcastGlyph.tsx': 1,
  'src/screens/main/history/HistoryStatsBar.tsx': 2,
  'src/screens/main/overlays/ActiveNavigationTopBar.tsx': 2,
  'src/screens/showcase/controls/ButtonShowcases.tsx': 2,
}

const controlForegroundPattern =
  /^(?:(?:theme\.)?control\.(?:text|textMuted|icon)|CONTROL_INK\.\w+)$/

const rawColorPattern =
  /^(?:#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8}|(?:rgb|rgba|hsl|hsla)\([^)]*\))$/i

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx)$/.test(entry.name) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx')
      ? [path]
      : []
  })
}

function isThemePath(node: ts.Node, path: string): boolean {
  return ts.isPropertyAccessExpression(node) && node.getText() === path
}

function isDirectControlForeground(node: ts.Node): boolean {
  return ts.isPropertyAccessExpression(node) && controlForegroundPattern.test(node.getText())
}

function isInsideStaticStyle(node: ts.Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (ts.isCallExpression(parent) && parent.expression.getText() === 'StyleSheet.create')
      return true
  }
  return false
}

export function checkThemeColors(source: string, filename: string): string[] {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true)
  const problems: string[] = []
  let fixedDarkCount = 0
  let directControlForegroundCount = 0

  function report(node: ts.Node, message: string) {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
    problems.push(`${filename}:${line + 1}: ${message}`)
  }

  function visit(node: ts.Node) {
    if (isThemePath(node, 'theme.palette.slate')) fixedDarkCount++
    if (!surfaceComponentFiles.has(filename) && isDirectControlForeground(node)) {
      directControlForegroundCount++
    }

    if (
      (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
      rawColorPattern.test(node.text.trim()) &&
      filename !== 'src/constants/theme.ts' &&
      !fixedMapStyleFiles.has(filename)
    ) {
      report(node, 'define colors in theme.ts or use a reviewed fixed map-style token')
    }

    if (
      ts.isCallExpression(node) &&
      node.expression.getText(file) === 'theme.alpha' &&
      node.arguments[0]?.getText(file) === 'theme.neutral.border' &&
      isInsideStaticStyle(node)
    ) {
      report(node, 'resolve neutral.border during render before applying alpha')
    }

    ts.forEachChild(node, visit)
  }

  visit(file)

  const approvedControlForegrounds = directControlForegroundUses[filename] ?? 0
  if (directControlForegroundCount !== approvedControlForegrounds) {
    problems.push(
      `${filename}: direct control foreground uses: ${directControlForegroundCount}, approved: ${approvedControlForegrounds} (use useSurfaceColors or useAccentColor)`,
    )
  }

  const expected = fixedDarkUses[filename] ?? 0
  if (fixedDarkCount !== expected) {
    problems.push(
      `${filename}: fixed theme.palette.slate uses: ${fixedDarkCount}, approved: ${expected}`,
    )
  }
  return problems
}

export function checkSourceThemeColors(root = process.cwd()): string[] {
  return sourceFiles(join(root, 'src')).flatMap((path) => {
    const filename = relative(root, path).replaceAll('\\', '/')
    return checkThemeColors(readFileSync(path, 'utf8'), filename)
  })
}

if (import.meta.main) {
  const problems = checkSourceThemeColors()
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exitCode = 1
  } else {
    console.log('Theme color source check passed')
  }
}
