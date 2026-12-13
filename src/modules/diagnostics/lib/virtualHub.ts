const HOST_PATTERN = /^https?:\/\/(\[[^\]]+\]|[^/:?#]+)/i
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i
const HUB_URL_PATTERN = /^https?:\/\/(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?(\/[^?#@]*)?$/i

export type HubUrlInput = { url: string | null } | { error: string }

export function metroHostOf(scriptUrl: string | null | undefined): string | null {
  return scriptUrl?.match(HOST_PATTERN)?.[1] ?? null
}

export function parseHubUrl(input: string): HubUrlInput {
  const trimmed = input.trim().replace(/\/+$/, '')
  if (!trimmed) return { url: null }
  const url = SCHEME_PATTERN.test(trimmed) ? trimmed : `http://${trimmed}`
  return HUB_URL_PATTERN.test(url)
    ? { url }
    : { error: 'Enter an http:// or https:// address with no query' }
}
