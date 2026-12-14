export interface DeviceTokenExchange {
  accountId: string
  deviceToken: string
}

type Fetcher = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

// @parity /modules/vescape-core/android/src/main/java/expo/modules/vescapecore/appstatus/AppStatusCoordinator.kt `APP_VERSION_HEADER`
// @parity /modules/vescape-core/ios/appstatus/AppStatusCoordinator.swift `appVersionHeader`
const APP_VERSION_HEADER = 'Vescape-App-Version'

interface ExchangeDeviceTokenOptions {
  serverUrl: string
  clerkToken: string
  appVersion: string
  fetcher?: Fetcher
}

export async function exchangeDeviceToken({
  serverUrl,
  clerkToken,
  appVersion,
  fetcher = fetch,
}: ExchangeDeviceTokenOptions): Promise<DeviceTokenExchange> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)
  const response = await fetcher(`${serverUrl.replace(/\/+$/, '')}/api/auth/device-tokens`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${clerkToken}`,
      [APP_VERSION_HEADER]: appVersion,
    },
    signal: controller.signal,
  }).finally(() => clearTimeout(timeout))

  if (!response.ok) throw new Error(`Device credential exchange failed (${response.status})`)
  const body: unknown = await response.json()
  if (!isExchangeResponse(body)) throw new Error('Device credential exchange response is invalid')
  return body
}

interface FetchAccountIdOptions {
  serverUrl: string
  clerkToken: string
  appVersion: string
  fetcher?: Fetcher
}

const UPGRADE_REQUIRED = 426

export async function fetchAccountId({
  serverUrl,
  clerkToken,
  appVersion,
  fetcher = fetch,
}: FetchAccountIdOptions): Promise<string | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)
  const response = await fetcher(`${serverUrl.replace(/\/+$/, '')}/api/account`, {
    headers: {
      Authorization: `Bearer ${clerkToken}`,
      [APP_VERSION_HEADER]: appVersion,
    },
    signal: controller.signal,
  }).finally(() => clearTimeout(timeout))

  if (response.status === UPGRADE_REQUIRED) return null
  if (!response.ok) throw new Error(`Account lookup failed (${response.status})`)
  const body = (await response.json()) as { id?: unknown } | null
  if (typeof body?.id !== 'string') throw new Error('Account lookup response is invalid')
  return body.id
}

function isExchangeResponse(value: unknown): value is DeviceTokenExchange {
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return typeof record.accountId === 'string' && typeof record.deviceToken === 'string'
}
