const HOST_PATTERN = /^https?:\/\/(\[[^\]]+\]|[^/:?#]+)/i
const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*:\/\//i

export function metroHostOf(scriptUrl: string | null | undefined): string | null {
  return scriptUrl?.match(HOST_PATTERN)?.[1] ?? null
}

export function normalizeHubUrl(input: string): string | null {
  const trimmed = input.trim().replace(/\/+$/, '')
  if (!trimmed) return null
  return SCHEME_PATTERN.test(trimmed) ? trimmed : `http://${trimmed}`
}

export function isHubUrl(url: string): boolean {
  return /^https?:\/\/[^/]+/i.test(url)
}
