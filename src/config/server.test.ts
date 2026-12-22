import { expect, test } from 'bun:test'

import { toRideTogetherWebSocketUrl } from '@/config/server'

test.each([
  ['https://api.vescape.app', 'wss://api.vescape.app/ws/ride-together'],
  ['http://localhost:3000', 'ws://localhost:3000/ws/ride-together'],
  ['http://localhost:3000/', 'ws://localhost:3000/ws/ride-together'],
])('builds the dedicated Ride Together WebSocket endpoint from %s', (serverUrl, expected) => {
  expect(toRideTogetherWebSocketUrl(serverUrl)).toBe(expected)
})
