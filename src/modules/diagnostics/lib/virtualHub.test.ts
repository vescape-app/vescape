import { describe, expect, test } from 'bun:test'

import { isHubUrl, metroHostOf, normalizeHubUrl } from './virtualHub'

describe('metroHostOf', () => {
  test('takes the host of a Metro bundle URL without port or path', () => {
    expect(metroHostOf('http://192.168.1.20:8081/index.bundle?platform=ios&dev=true')).toBe(
      '192.168.1.20',
    )
    expect(metroHostOf('http://10.0.2.2:8081/.expo/.virtual-metro-entry.bundle')).toBe('10.0.2.2')
  })

  test('keeps IPv6 brackets so the host stays usable in a URL', () => {
    expect(metroHostOf('http://[::1]:8081/index.bundle')).toBe('[::1]')
  })

  test('has no host for an embedded bundle', () => {
    expect(metroHostOf('file:///data/app/index.android.bundle')).toBeNull()
    expect(metroHostOf(undefined)).toBeNull()
  })
})

describe('normalizeHubUrl', () => {
  test('adds http to a bare host and port and drops trailing slashes', () => {
    expect(normalizeHubUrl(' 192.168.1.20:7878/ ')).toBe('http://192.168.1.20:7878')
  })

  test('clears the override on an empty input', () => {
    expect(normalizeHubUrl('   ')).toBeNull()
  })

  test('keeps an explicit scheme so a ws URL fails validation instead of being rewritten', () => {
    const url = normalizeHubUrl('ws://mac.local:7878')
    expect(url).toBe('ws://mac.local:7878')
    expect(isHubUrl(url!)).toBe(false)
  })
})
