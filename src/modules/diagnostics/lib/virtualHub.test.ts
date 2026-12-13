import { describe, expect, test } from 'bun:test'

import { metroHostOf, parseHubUrl } from './virtualHub'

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

describe('parseHubUrl', () => {
  test('adds http to a bare host and port and drops trailing slashes', () => {
    expect(parseHubUrl(' 192.168.1.20:7878/ ')).toEqual({ url: 'http://192.168.1.20:7878' })
    expect(parseHubUrl('https://[::1]:7878/hub-proxy//')).toEqual({
      url: 'https://[::1]:7878/hub-proxy',
    })
  })

  test('clears the override on an empty input', () => {
    expect(parseHubUrl('   ')).toEqual({ url: null })
  })

  test('rejects other schemes instead of rewriting them', () => {
    expect(parseHubUrl('ws://mac.local:7878')).toHaveProperty('error')
  })

  test('rejects a query, fragment, credentials or missing host', () => {
    for (const input of [
      'http://mac.local:7878?token=1',
      'http://mac.local:7878#x',
      'http://user@mac.local:7878',
      'http://:7878',
    ]) {
      expect(parseHubUrl(input)).toHaveProperty('error')
    }
  })
})
