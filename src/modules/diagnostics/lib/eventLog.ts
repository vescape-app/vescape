import { getDiagnosticEvents, type LocalDiagnosticEvent } from 'vescape-core'

const SHARE_PAGE = 1_000
const MAX_SHARED_EVENTS = 10_000

export interface EventLogPage {
  events: LocalDiagnosticEvent[]
  hasMore: boolean
}

export async function olderEvents(
  loaded: readonly LocalDiagnosticEvent[],
  limit: number,
): Promise<EventLogPage> {
  const page = await getDiagnosticEvents({ toMs: loaded.at(-1)?.occurredAtMs, limit })
  const known = new Set(loaded.map((event) => event.id))
  const events = page.filter((event) => !known.has(event.id))
  return { events, hasMore: page.length === limit && events.length > 0 }
}

export async function collectEventLog(): Promise<LocalDiagnosticEvent[]> {
  const collected: LocalDiagnosticEvent[] = []
  for (let hasMore = true; hasMore && collected.length < MAX_SHARED_EVENTS;) {
    const page = await olderEvents(collected, SHARE_PAGE)
    collected.push(...page.events)
    hasMore = page.hasMore
  }
  return collected
}

export function formatEventLog(
  about: Record<string, unknown>,
  events: readonly LocalDiagnosticEvent[],
): string {
  const oldestFirst = [...events].sort((a, b) => a.occurredAtMs - b.occurredAtMs || a.id - b.id)
  const lines = oldestFirst.map(({ occurredAtMs, eventName, propertiesJson }) => ({
    at: new Date(occurredAtMs).toISOString(),
    event: eventName,
    properties: parseProperties(propertiesJson),
  }))
  return [about, ...lines].map((line) => JSON.stringify(line)).join('\n') + '\n'
}

function parseProperties(json: string): unknown {
  try {
    return JSON.parse(json)
  } catch {
    return json
  }
}
