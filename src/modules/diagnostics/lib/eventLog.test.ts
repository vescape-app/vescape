import { beforeEach, expect, mock, test } from 'bun:test'
import type { DiagnosticEventOptions, LocalDiagnosticEvent } from 'vescape-core'

let stored: LocalDiagnosticEvent[] = []

void mock.module('vescape-core', () => ({
  getDiagnosticEvents: ({ toMs = Infinity, limit = 200 }: DiagnosticEventOptions) =>
    Promise.resolve(stored.filter((event) => event.occurredAtMs <= toMs).slice(0, limit)),
}))

const { collectEventLog, formatEventLog, olderEvents } = await import('./eventLog')

const event = (id: number, occurredAtMs: number): LocalDiagnosticEvent => ({
  id,
  occurredAtMs,
  eventName: `event_${id}`,
  operation: null,
  phase: null,
  boardId: null,
  message: null,
  propertiesJson: '{"n":1}',
})

beforeEach(() => {
  stored = []
})

test('a page break inside one millisecond loses no events', async () => {
  stored = [event(4, 20), event(3, 10), event(2, 10), event(1, 5)]
  const first = await olderEvents([], 2)
  const second = await olderEvents(first.events, 3)
  expect([...first.events, ...second.events].map((e) => e.id)).toEqual([4, 3, 2, 1])
})

test('collects across pages and stops at the end', async () => {
  stored = Array.from({ length: 2_500 }, (_, index) => event(2_500 - index, 2_500 - index))
  expect(await collectEventLog()).toHaveLength(2_500)
})

test('writes one JSON object per line, oldest first', () => {
  const lines = formatEventLog({ app: '1.0' }, [event(2, 2_000), event(1, 1_000)])
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line))
  expect(lines).toEqual([
    { app: '1.0' },
    { at: '1970-01-01T00:00:01.000Z', event: 'event_1', properties: { n: 1 } },
    { at: '1970-01-01T00:00:02.000Z', event: 'event_2', properties: { n: 1 } },
  ])
})
