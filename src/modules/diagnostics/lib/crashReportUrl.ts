export const CRASH_REPORT_BASE_URL = 'https://vescape.app/report'
export const CRASH_REPORT_ERROR_MAX_LENGTH = 500

export interface CrashReportContext {
  error: string
  sentryEventId: string | null
  appVersion: string | null
  platform: string
}

export function crashReportUrl({
  error,
  sentryEventId,
  appVersion,
  platform,
}: CrashReportContext): string {
  const params = [
    ['error', error.trim().slice(0, CRASH_REPORT_ERROR_MAX_LENGTH)],
    ['sentry', sentryEventId],
    ['version', appVersion],
    ['platform', platform],
  ].filter((entry): entry is [string, string] => entry[1] != null && entry[1] !== '')
  const query = params.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')
  return query === '' ? CRASH_REPORT_BASE_URL : `${CRASH_REPORT_BASE_URL}?${query}`
}
