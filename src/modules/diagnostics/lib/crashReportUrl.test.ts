import { describe, expect, test } from 'bun:test'

import {
  CRASH_REPORT_ERROR_MAX_LENGTH,
  crashReportUrl,
} from '@/modules/diagnostics/lib/crashReportUrl'

describe('crashReportUrl', () => {
  test('encodes the error, Sentry event, version and platform', () => {
    const url = crashReportUrl({
      error: 'TypeError: x is undefined & y=1',
      sentryEventId: 'abc123',
      appVersion: '1.2.3',
      platform: 'android',
    })
    const parsed = new URL(url)
    expect(parsed.origin + parsed.pathname).toBe('https://vescape.app/report')
    expect(parsed.searchParams.get('error')).toBe('TypeError: x is undefined & y=1')
    expect(parsed.searchParams.get('sentry')).toBe('abc123')
    expect(parsed.searchParams.get('version')).toBe('1.2.3')
    expect(parsed.searchParams.get('platform')).toBe('android')
  })

  test('drops missing values and truncates long errors', () => {
    const url = crashReportUrl({
      error: 'e'.repeat(CRASH_REPORT_ERROR_MAX_LENGTH + 50),
      sentryEventId: null,
      appVersion: null,
      platform: 'ios',
    })
    const parsed = new URL(url)
    expect(parsed.searchParams.has('sentry')).toBe(false)
    expect(parsed.searchParams.has('version')).toBe(false)
    expect(parsed.searchParams.get('error')).toHaveLength(CRASH_REPORT_ERROR_MAX_LENGTH)
  })
})
