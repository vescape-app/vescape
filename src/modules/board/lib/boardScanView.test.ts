import { describe, expect, it } from 'bun:test'

import { boardScanView } from '@/modules/board/lib/boardScanView'

const SCANNING = {
  permission: 'granted',
  scanStatus: 'scanning',
  boardPhase: 'idle',
  boardCount: 0,
  waitedLong: false,
} as const

describe('boardScanView', () => {
  it('shows found boards even when the phone radio cannot scan', () => {
    expect(boardScanView({ ...SCANNING, scanStatus: 'bluetooth-off', boardCount: 1 })).toBe('found')
    expect(boardScanView({ ...SCANNING, permission: 'denied', boardCount: 1 })).toBe('found')
  })

  it('names what stops the scan', () => {
    expect(boardScanView({ ...SCANNING, permission: 'denied' })).toBe('blocked')
    expect(boardScanView({ ...SCANNING, scanStatus: 'unauthorized' })).toBe('blocked')
    expect(boardScanView({ ...SCANNING, scanStatus: 'bluetooth-off' })).toBe('bluetooth-off')
    expect(boardScanView({ ...SCANNING, scanStatus: 'error', waitedLong: true })).toBe('error')
  })

  it('does not pretend to search while another board holds the connection', () => {
    expect(boardScanView({ ...SCANNING, scanStatus: 'idle', boardPhase: 'connected' })).toBe('busy')
    expect(boardScanView({ ...SCANNING, boardPhase: 'connected', boardCount: 1 })).toBe('busy')
    expect(boardScanView({ ...SCANNING, scanStatus: 'idle' })).toBe('searching')
  })

  it('reports no board only after waiting', () => {
    expect(boardScanView(SCANNING)).toBe('searching')
    expect(boardScanView({ ...SCANNING, waitedLong: true })).toBe('none')
  })
})
