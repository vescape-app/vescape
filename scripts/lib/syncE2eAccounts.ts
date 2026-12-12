import type { E2eAccount } from './publicRideAccounts.ts'

export const SYNC_PRIMARY_ACCOUNT: E2eAccount = {
  id: '00000000-0000-4000-8000-0000000000f1',
  token: 'e2e-sync-primary-device-token',
  nick: 'Sync',
}

export const SYNC_SECOND_ACCOUNT: E2eAccount = {
  id: '00000000-0000-4000-8000-0000000000f2',
  token: 'e2e-sync-second-device-token',
  nick: 'Sync Two',
}

export const SYNC_ACCOUNTS = [SYNC_PRIMARY_ACCOUNT, SYNC_SECOND_ACCOUNT]
