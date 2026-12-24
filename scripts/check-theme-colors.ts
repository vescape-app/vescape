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

const reviewedInheritedControlSurfaces = new Set([
  'src/components/controls/PillSelector.tsx',
  'src/components/forms/SearchInput.tsx',
  'src/modules/board/components/BrandPills.tsx',
  'src/modules/history/components/HistoryPanelNav.tsx',
  'src/modules/history/components/HistoryRideLabel.tsx',
  'src/modules/map/components/MapStyleSwitch.tsx',
  'src/modules/ride-together/components/BroadcastGlyph.tsx',
  'src/screens/showcase/controls/ExpandableCircleMenuShowcase.tsx',
])

const controlForegroundPattern =
  /^(?:(?:theme\.)?control\.(?:text|textMuted|icon)|CONTROL_INK\.\w+)$/
const controlBackgroundPattern = /^(?:theme\.)?control\.background\w*$/
const controlBackgroundHelpers = new Set([
  'useColoredAction',
  'resolveColoredAction',
  'useColoredControlSurface',
])

const rawColorPattern =
  /^(?:#[\da-f]{3,4}|#[\da-f]{6}|#[\da-f]{8}|(?:rgb|rgba|hsl|hsla)\([^)]*\))$/i

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [path] : []
  })
}

function isThemePath(node: ts.Node, path: string): boolean {
  return ts.isPropertyAccessExpression(node) && node.getText() === path
}

function isCallTo(node: ts.Node, matches: (name: string) => boolean): boolean {
  return ts.isCallExpression(node) && matches(node.expression.getText())
}

function isControlForeground(node: ts.Node): boolean {
  return (
    (ts.isPropertyAccessExpression(node) && controlForegroundPattern.test(node.getText())) ||
    isCallTo(node, (name) => name === 'useColoredActionForeground')
  )
}

function paintsControlSurface(node: ts.Node): boolean {
  return (
    (ts.isPropertyAccessExpression(node) && controlBackgroundPattern.test(node.getText())) ||
    (ts.isSpreadAssignment(node) && node.expression.getText() === 'widgetSurface') ||
    isCallTo(node, (name) => controlBackgroundHelpers.has(name))
  )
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
  let controlForeground: ts.Node | undefined
  let hasControlSurface = false

  function report(node: ts.Node, message: string) {
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file))
    problems.push(`${filename}:${line + 1}: ${message}`)
  }

  function visit(node: ts.Node) {
    if (isThemePath(node, 'theme.palette.slate')) fixedDarkCount++
    if (isControlForeground(node)) controlForeground ??= node
    if (paintsControlSurface(node)) hasControlSurface = true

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
  const inheritsControlSurface = controlForeground !== undefined && !hasControlSurface
  const reviewed = reviewedInheritedControlSurfaces.has(filename)
  if (controlForeground && inheritsControlSurface && !reviewed) {
    report(
      controlForeground,
      'control foreground without a control surface; use theme.neutral or review the parent surface',
    )
  }
  if (reviewed && !inheritsControlSurface) {
    problems.push(`${filename}: remove the stale reviewed control surface entry`)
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
