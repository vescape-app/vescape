import { beforeEach, describe, expect, mock, test } from 'bun:test'
import type { RiderProfile } from 'vescape-core'

let credential: { state: 'ready'; accountId: string } | { state: 'none' } = {
  state: 'ready',
  accountId: 'acc-1',
}
let loadedProfile: RiderProfile | null = null
let saveProfileImpl: (nick: string, nationality: string | null) => Promise<RiderProfile> = async (
  nick,
  nationality,
) => ({
  accountId: 'acc-1',
  nick,
  nationality,
})

const saveRiderProfileMock = mock((nick: string, nationality: string | null) =>
  saveProfileImpl(nick, nationality),
)

mock.module('vescape-core', () => ({
  getDeviceCredentialState: () => credential,
  getRiderProfile: async () => loadedProfile,
  saveRiderProfile: saveRiderProfileMock,
}))

const { resolveAuthFlowStep, submitWelcomeProfile } = await import('./authFlow')
const { useRiderProfileStore } = await import('../store/riderProfileStore')

beforeEach(() => {
  credential = { state: 'ready', accountId: 'acc-1' }
  loadedProfile = null
  saveRiderProfileMock.mockClear()
  saveProfileImpl = async (nick, nationality) => ({
    accountId: 'acc-1',
    nick,
    nationality,
  })
  useRiderProfileStore.getState().clear()
})

describe('resolveAuthFlowStep', () => {
  test('stays on Clerk auth before the session becomes active', () => {
    expect(
      resolveAuthFlowStep({
        sessionActive: false,
        deviceAuthStatus: 'idle',
        deviceAuthError: null,
        linkedAccountId: null,
        profile: null,
        profileLoaded: false,
        profileError: null,
      }),
    ).toEqual({ kind: 'auth' })
  })

  test('returning rider with existing nick goes straight through without welcome step', () => {
    expect(
      resolveAuthFlowStep({
        sessionActive: true,
        deviceAuthStatus: 'ready',
        deviceAuthError: null,
        linkedAccountId: 'acc-1',
        profile: { nick: 'kuba_rides', nationality: 'PL' },
        profileLoaded: true,
        profileError: null,
      }),
    ).toEqual({ kind: 'complete' })
  })

  test('returning rider with nick and blank country goes straight through', () => {
    expect(
      resolveAuthFlowStep({
        sessionActive: true,
        deviceAuthStatus: 'ready',
        deviceAuthError: null,
        linkedAccountId: 'acc-1',
        profile: { nick: 'kuba_rides', nationality: null },
        profileLoaded: true,
        profileError: null,
      }),
    ).toEqual({ kind: 'complete' })
  })

  test('waits in loading while device credential and profile hydrate, then routes returning rider straight through', () => {
    const provisioning = resolveAuthFlowStep({
      sessionActive: true,
      deviceAuthStatus: 'provisioning',
      deviceAuthError: null,
      linkedAccountId: null,
      profile: null,
      profileLoaded: false,
      profileError: null,
    })
    expect(provisioning).toEqual({ kind: 'loading' })

    const loadingProfile = resolveAuthFlowStep({
      sessionActive: true,
      deviceAuthStatus: 'ready',
      deviceAuthError: null,
      linkedAccountId: 'acc-1',
      profile: null,
      profileLoaded: false,
      profileError: null,
    })
    expect(loadingProfile).toEqual({ kind: 'loading' })

    const hydrated = resolveAuthFlowStep({
      sessionActive: true,
      deviceAuthStatus: 'ready',
      deviceAuthError: null,
      linkedAccountId: 'acc-1',
      profile: { nick: 'returning_rider', nationality: null },
      profileLoaded: true,
      profileError: null,
    })
    expect(hydrated).toEqual({ kind: 'complete' })
  })

  test('new rider without nick transitions into welcome step once hydrated', () => {
    expect(
      resolveAuthFlowStep({
        sessionActive: true,
        deviceAuthStatus: 'ready',
        deviceAuthError: null,
        linkedAccountId: 'acc-new',
        profile: null,
        profileLoaded: true,
        profileError: null,
      }),
    ).toEqual({ kind: 'welcome' })

    expect(
      resolveAuthFlowStep({
        sessionActive: true,
        deviceAuthStatus: 'ready',
        deviceAuthError: null,
        linkedAccountId: 'acc-new',
        profile: { nick: '   ', nationality: null },
        profileLoaded: true,
        profileError: null,
      }),
    ).toEqual({ kind: 'welcome' })
  })

  test('surfaces device provisioning and profile loading failures gracefully', () => {
    expect(
      resolveAuthFlowStep({
        sessionActive: true,
        deviceAuthStatus: 'failed',
        deviceAuthError: 'Offline',
        linkedAccountId: null,
        profile: null,
        profileLoaded: false,
        profileError: null,
      }),
    ).toEqual({ kind: 'error', source: 'device', message: 'Offline' })

    expect(
      resolveAuthFlowStep({
        sessionActive: true,
        deviceAuthStatus: 'ready',
        deviceAuthError: null,
        linkedAccountId: 'acc-1',
        profile: null,
        profileLoaded: false,
        profileError: 'Could not reach the server. Check your connection.',
      }),
    ).toEqual({
      kind: 'error',
      source: 'profile',
      message: 'Could not reach the server. Check your connection.',
    })
  })
})

describe('submitWelcomeProfile', () => {
  test('validation error rejects before saving so the rider can fix input and retry', async () => {
    await useRiderProfileStore.getState().load()

    const result = await submitWelcomeProfile('ab', 'PL', useRiderProfileStore.getState().save)
    expect(result).toEqual({
      ok: false,
      error: 'Nick must be 3–20 letters, digits or underscores.',
    })
    expect(saveRiderProfileMock).not.toHaveBeenCalled()
    expect(useRiderProfileStore.getState().profile).toBeNull()
  })

  test('save error preserves welcome state for retry, and subsequent save completes the flow', async () => {
    await useRiderProfileStore.getState().load()
    expect(
      resolveAuthFlowStep({
        sessionActive: true,
        deviceAuthStatus: 'ready',
        deviceAuthError: null,
        linkedAccountId: 'acc-1',
        profile: useRiderProfileStore.getState().profile,
        profileLoaded: useRiderProfileStore.getState().loaded,
        profileError: useRiderProfileStore.getState().error,
      }),
    ).toEqual({ kind: 'welcome' })

    saveProfileImpl = async () => {
      throw Object.assign(new Error('Nick taken'), { code: 'RIDER_PROFILE_NICK_TAKEN' })
    }
    const failed = await submitWelcomeProfile(
      'taken_nick',
      'pl',
      useRiderProfileStore.getState().save,
    )
    expect(failed).toEqual({
      ok: false,
      error: 'That nick is taken. Try another one.',
    })
    expect(useRiderProfileStore.getState().profile).toBeNull()
    expect(
      resolveAuthFlowStep({
        sessionActive: true,
        deviceAuthStatus: 'ready',
        deviceAuthError: null,
        linkedAccountId: 'acc-1',
        profile: useRiderProfileStore.getState().profile,
        profileLoaded: useRiderProfileStore.getState().loaded,
        profileError: useRiderProfileStore.getState().error,
      }),
    ).toEqual({ kind: 'welcome' })

    saveProfileImpl = async (nick, nationality) => ({
      accountId: 'acc-1',
      nick,
      nationality,
    })
    const saved = await submitWelcomeProfile(
      '  fresh_rider ',
      ' pl ',
      useRiderProfileStore.getState().save,
    )
    expect(saved).toEqual({
      ok: true,
      profile: { accountId: 'acc-1', nick: 'fresh_rider', nationality: 'PL' },
    })
    expect(saveRiderProfileMock).toHaveBeenLastCalledWith('fresh_rider', 'PL')
    expect(
      resolveAuthFlowStep({
        sessionActive: true,
        deviceAuthStatus: 'ready',
        deviceAuthError: null,
        linkedAccountId: 'acc-1',
        profile: useRiderProfileStore.getState().profile,
        profileLoaded: useRiderProfileStore.getState().loaded,
        profileError: useRiderProfileStore.getState().error,
      }),
    ).toEqual({ kind: 'complete' })
  })

  test('allows saving nick with optional country left blank', async () => {
    await useRiderProfileStore.getState().load()

    const saved = await submitWelcomeProfile('solo_rider', '', useRiderProfileStore.getState().save)
    expect(saved).toEqual({
      ok: true,
      profile: { accountId: 'acc-1', nick: 'solo_rider', nationality: null },
    })
    expect(saveRiderProfileMock).toHaveBeenLastCalledWith('solo_rider', null)
  })
})
