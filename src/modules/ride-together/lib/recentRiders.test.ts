import { expect, test } from 'bun:test'

import { recentRidersNotLive, recentRiderStatus } from './recentRiders'

const rider = (distanceKm: number, lastSeenDay: string, accountId = 'a') => ({
  accountId,
  nick: 'Ola',
  nationality: null,
  distanceKm,
  lastSeenDay,
})
const now = Date.UTC(2026, 5, 30, 0, 5)

test('says distance and day coarsely, counting UTC days', () => {
  expect(recentRiderStatus(rider(0, '2026-06-30'), now, 'km')).toBe('< 1 km · today')
  expect(recentRiderStatus(rider(2, '2026-06-29'), now, 'km')).toBe('2 km · yesterday')
  expect(recentRiderStatus(rider(5, '2026-06-27'), now, 'km')).toBe('5 km · 3 days ago')
  expect(recentRiderStatus(rider(2, '2026-07-01'), now, 'km')).toBe('2 km · today')
})

test('follows the distance unit', () => {
  expect(recentRiderStatus(rider(0, '2026-06-30'), now, 'mi')).toBe('< 1 mi · today')
  expect(recentRiderStatus(rider(10, '2026-06-30'), now, 'mi')).toBe('6 mi · today')
})

test('a rider who went live leaves the recent list', () => {
  const recent = [rider(1, '2026-06-30', 'a'), rider(2, '2026-06-30', 'b')]
  expect(recentRidersNotLive(recent, [{ id: 'a' }]).map((r) => r.accountId)).toEqual(['b'])
})
