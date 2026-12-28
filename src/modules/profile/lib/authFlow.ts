import type { RiderProfile } from 'vescape-core'

import { parseRiderProfileDraft, type RiderProfileDraft } from '@/modules/profile/lib/riderProfile'
import type { DeviceAuthStatus } from '@/modules/profile/store/deviceAuthStore'

export interface AuthFlowInput {
  sessionActive: boolean
  deviceAuthStatus: DeviceAuthStatus
  deviceAuthError: string | null
  linkedAccountId: string | null
  profile: Pick<RiderProfile, 'nick' | 'nationality'> | null
  profileLoaded: boolean
  profileError: string | null
}

export type AuthFlowStep =
  | { kind: 'auth' }
  | { kind: 'loading' }
  | { kind: 'welcome' }
  | { kind: 'complete' }
  | { kind: 'error'; source: 'device' | 'profile'; message: string }

export type WelcomeSubmitResult = { ok: true; profile: RiderProfile } | { ok: false; error: string }

export function hasRiderNick(profile: Pick<RiderProfile, 'nick'> | null | undefined): boolean {
  return Boolean(profile?.nick.trim())
}

export function resolveAuthFlowStep(input: AuthFlowInput): AuthFlowStep {
  if (!input.sessionActive) return { kind: 'auth' }

  if (input.linkedAccountId !== null) {
    if (input.profileLoaded) {
      return hasRiderNick(input.profile) ? { kind: 'complete' } : { kind: 'welcome' }
    }
    if (input.profileError !== null) {
      return { kind: 'error', source: 'profile', message: input.profileError }
    }
    return { kind: 'loading' }
  }

  if (input.deviceAuthStatus === 'failed') {
    return {
      kind: 'error',
      source: 'device',
      message: input.deviceAuthError ?? 'Could not connect this phone to your account.',
    }
  }

  return { kind: 'loading' }
}

export async function submitWelcomeProfile(
  nick: string,
  nationality: string,
  save: (draft: RiderProfileDraft) => Promise<RiderProfile>,
): Promise<WelcomeSubmitResult> {
  const parsed = parseRiderProfileDraft(nick, nationality)
  if ('error' in parsed) return { ok: false, error: parsed.error }
  try {
    const profile = await save(parsed.draft)
    return { ok: true, profile }
  } catch (reason) {
    return {
      ok: false,
      error:
        reason instanceof Error ? reason.message : 'Your rider profile is unavailable right now.',
    }
  }
}
