import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'

const SWIFT_ROOT = 'modules/vescape-core/core/swift'
const KOTLIN_ROOT = 'modules/vescape-core/core/kotlin/src'

const SWIFT_BANNED = [
  /^\s*(@testable\s+)?import\s+(UIKit|ActivityKit|WatchConnectivity|WatchKit|WidgetKit|AVFoundation|AVFAudio|UserNotifications|CoreBluetooth|CoreLocation|MapKit|GRDB|ExpoModulesCore|Sentry|VescapeNative)\b/,
  /\bUserDefaults\.standard\b/,
  /#if\s+(os\(iOS\)|canImport\(UIKit\))/,
]

const KOTLIN_BANNED = [
  /^\s*import\s+android\./,
  /^\s*import\s+androidx\.(?!annotation\.)/,
  /^\s*import\s+(expo|io\.sentry|com\.google\.android)\./,
]

function files(root: string, extension: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name)
    if (entry.isDirectory()) return entry.name === 'build' ? [] : files(path, extension)
    return extname(entry.name) === extension ? [path] : []
  })
}

function violations(root: string, extension: string, banned: RegExp[]): string[] {
  return files(root, extension).flatMap((path) =>
    readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((line, index) =>
        banned.some((pattern) => pattern.test(line))
          ? [`${path}:${index + 1}: ${line.trim()}`]
          : [],
      ),
  )
}

test('Swift core stays free of phone frameworks, persistence globals, and iOS-only branches', () => {
  expect(violations(SWIFT_ROOT, '.swift', SWIFT_BANNED)).toEqual([])
})

test('Kotlin core stays free of Android, Expo, and Sentry APIs', () => {
  expect(violations(KOTLIN_ROOT, '.kt', KOTLIN_BANNED)).toEqual([])
})
