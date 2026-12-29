import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const APP_ROOT = join(import.meta.dir, '../app')
const MAX_ROUTE_LINES = 35

const EXCEPTIONS = [
  '_layout.tsx',
  'dev/',
  'e2e-seed.tsx',
  'editBoard/link.tsx',
  'index.tsx',
  'settings/components/',
  'settings/dev.tsx',
  'settings/navigationDiagnostic.tsx',
]

const isException = (route: string) =>
  EXCEPTIONS.some((path) => (path.endsWith('/') ? route.startsWith(path) : route === path))

test('route files stay thin, with screen bodies in src/screens or src/modules', () => {
  const oversized = readdirSync(APP_ROOT, { recursive: true, encoding: 'utf8' })
    .filter((route) => /\.tsx?$/.test(route) && !isException(route))
    .map((route) => ({
      route,
      lines: readFileSync(join(APP_ROOT, route), 'utf8').trimEnd().split('\n').length,
    }))
    .filter(({ lines }) => lines > MAX_ROUTE_LINES)

  expect(oversized).toEqual([])
})
