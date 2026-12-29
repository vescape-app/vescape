import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

const BASELINE_PATH = 'scripts/check-ui-kit-baseline.json'

const RULES = {
  pressable: 'raw react-native pressables (use Touchable, Button, IconButton or ListRow)',
  fontSize: 'literal fontSize (use a Text variant)',
  staticColor: 'adaptive theme colors in a static style (use createThemedStyles and its t tokens)',
} as const

type Rule = keyof typeof RULES
export type UiKitCounts = Partial<Record<Rule, number>>
export type UiKitBaseline = Record<string, UiKitCounts>

const ruleNames = Object.keys(RULES) as Rule[]

const kitSources = new Set([
  'src/components/base/Text.tsx',
  'src/components/base/Touchable.tsx',
  'src/constants/theme.ts',
  'src/constants/typography.ts',
])

const pressablePattern = /^(?:Pressable|Touchable\w+)$/
const adaptiveThemePattern =
  /^(?:neutral|control|status|telemetry|tune|light|settingsIcon|banner|weather|zone|interaction\.(?:pressedBg|ripple\w*)|palette\.(?!mono\b|slate\b)\w+)(?:\.|$)/

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

function importedNames(file: ts.SourceFile, module: string): Map<string, string> {
  const names = new Map<string, string>()
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
    if (statement.moduleSpecifier.text !== module) continue
    const bindings = statement.importClause?.namedBindings
    if (!bindings || !ts.isNamedImports(bindings)) continue
    for (const element of bindings.elements) {
      names.set(element.name.text, (element.propertyName ?? element.name).text)
    }
  }
  return names
}

function isInsideStyleSheet(node: ts.Node): boolean {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (!ts.isCallExpression(parent)) continue
    const callee = parent.expression.getText()
    if (callee === 'StyleSheet.create' || callee === 'createThemedStyles') return true
  }
  return false
}

export function countUiKitUses(source: string, filename: string): UiKitCounts {
  if (kitSources.has(filename)) return {}
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true)
  const reactNative = importedNames(file, 'react-native')
  const themeNames = importedNames(file, '@/constants/theme')
  const counts: UiKitCounts = {}
  const count = (rule: Rule) => {
    counts[rule] = (counts[rule] ?? 0) + 1
  }

  function isRawPressable(node: ts.Node): boolean {
    return (
      ts.isIdentifier(node) &&
      pressablePattern.test(reactNative.get(node.text) ?? '') &&
      !ts.isImportSpecifier(node.parent) &&
      !ts.isJsxClosingElement(node.parent) &&
      !ts.isPropertyAccessExpression(node.parent)
    )
  }

  function isAdaptiveColor(node: ts.Node): boolean {
    if (!ts.isPropertyAccessExpression(node) || ts.isPropertyAccessExpression(node.parent))
      return false
    const [root, ...rest] = node.getText(file).split('.')
    const imported = themeNames.get(root)
    if (!imported) return false
    const path = imported === 'theme' ? rest : [imported, ...rest]
    return adaptiveThemePattern.test(path.join('.')) && isInsideStyleSheet(node)
  }

  function visit(node: ts.Node) {
    if (isRawPressable(node)) count('pressable')
    if (
      ts.isPropertyAssignment(node) &&
      node.name.getText(file) === 'fontSize' &&
      ts.isNumericLiteral(node.initializer)
    ) {
      count('fontSize')
    }
    if (isAdaptiveColor(node)) count('staticColor')
    ts.forEachChild(node, visit)
  }

  visit(file)
  return counts
}

export function findUiKitGrowth(current: UiKitBaseline, baseline: UiKitBaseline): string[] {
  return Object.keys(current)
    .sort()
    .flatMap((filename) =>
      ruleNames.flatMap((rule) => {
        const uses = current[filename][rule] ?? 0
        const allowed = baseline[filename]?.[rule] ?? 0
        return uses > allowed ? [`${filename}: ${uses} ${RULES[rule]}, allowed: ${allowed}`] : []
      }),
    )
}

export function lowerUiKitBaseline(current: UiKitBaseline, baseline: UiKitBaseline): UiKitBaseline {
  return Object.fromEntries(
    Object.keys(baseline)
      .sort()
      .flatMap((filename) => {
        const counts: UiKitCounts = {}
        for (const rule of ruleNames) {
          const uses = Math.min(current[filename]?.[rule] ?? 0, baseline[filename][rule] ?? 0)
          if (uses > 0) counts[rule] = uses
        }
        return Object.keys(counts).length > 0 ? [[filename, counts]] : []
      }),
  )
}

export function countSourceUiKitUses(root = process.cwd()): UiKitBaseline {
  return Object.fromEntries(
    sourceFiles(join(root, 'src')).flatMap((path) => {
      const filename = relative(root, path).replaceAll('\\', '/')
      const counts = countUiKitUses(readFileSync(path, 'utf8'), filename)
      return Object.keys(counts).length > 0 ? [[filename, counts]] : []
    }),
  )
}

export function readUiKitBaseline(root = process.cwd()): UiKitBaseline {
  return JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8')) as UiKitBaseline
}

if (import.meta.main) {
  const current = countSourceUiKitUses()
  if (process.argv.includes('--update')) {
    const lowered = lowerUiKitBaseline(current, readUiKitBaseline())
    writeFileSync(BASELINE_PATH, `${JSON.stringify(lowered, null, 2)}\n`)
  }
  const problems = findUiKitGrowth(current, readUiKitBaseline())
  if (problems.length > 0) {
    console.error(problems.join('\n'))
    process.exitCode = 1
  } else {
    console.log('UI kit check passed')
  }
}
