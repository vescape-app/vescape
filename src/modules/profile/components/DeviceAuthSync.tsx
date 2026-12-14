import { useAuth, useSession } from '@clerk/expo'
import { useCallback, useEffect, useRef, useState } from 'react'

import { ConfirmModal } from '@/components/modals/ConfirmModal'
import { SERVER_URL } from '@/config/server'
import {
  addAppStatusListener,
  clearDeviceCredential,
  getDeviceCredentialState,
  provisionDeviceCredential,
  revokeDeviceCredential,
} from 'vescape-core'

import { useDeviceAuthStore } from '@/modules/profile/store/deviceAuthStore'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'
import { useAccountLinkCheck } from '@/modules/profile/hooks/useAccountLinkCheck'
import { installedAppVersion } from '@/modules/profile/lib/installedAppVersion'
import { exchangeDeviceToken } from '@/modules/profile/lib/deviceAuth'
import {
  DeviceProvisioningSuspendedError,
  isDeviceProvisioningSuspended,
  resumeDeviceProvisioning,
  startDeviceProvisioning,
  type DeviceProvisioningSteps,
} from '@/modules/profile/lib/deviceProvisioning'
import { readDeviceCredential } from '@/modules/profile/lib/readDeviceCredential'

export function DeviceAuthSync() {
  const { getToken, isLoaded, isSignedIn, signOut } = useAuth({
    treatPendingAsSignedOut: false,
  })
  const { session } = useSession()
  const retryRequestId = useDeviceAuthStore((state) => state.retryRequestId)
  const setStatus = useDeviceAuthStore((state) => state.setStatus)
  const retry = useDeviceAuthStore((state) => state.retry)
  const checkLink = useAccountLinkCheck()
  const linkedNick = useRiderProfileStore((state) => state.profile?.nick ?? null)
  const [switchSessionId, setSwitchSessionId] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState<string | null>(null)
  const sessionId = session?.id ?? null
  const currentSessionId = useRef(sessionId)
  useEffect(() => {
    currentSessionId.current = sessionId
  }, [sessionId])

  const tryProvision = useCallback(() => {
    if (!isLoaded || !isSignedIn || !session || isDeviceProvisioningSuspended()) return
    const credential = readDeviceCredential(getDeviceCredentialState)
    if (!credential.status) {
      setStatus('failed', credential.error)
      return
    }
    const state = credential.status.state
    if (state === 'ready') {
      setStatus('ready')
      const { accountId } = credential.status
      if (!accountId) return
      checkLink(accountId)
        .then((link) => {
          if (link !== 'different' || currentSessionId.current !== session.id) return
          if (isDeviceProvisioningSuspended() || linkedAccountId() !== accountId) return
          setSwitchSessionId(session.id)
        })
        .catch((error: unknown) => console.warn('Account link check failed', error))
      return
    }
    if (state === 'rejected') {
      setStatus('failed', 'Native credential was rejected')
      clearDeviceCredential()
      void signOut()
      return
    }
    const run = startDeviceProvisioning(session.id, provisioningSteps(getToken))
    if (run === null) return
    setStatus('provisioning')
    run
      .then(() => setStatus('ready'))
      .catch((error: unknown) => {
        if (!(error instanceof DeviceProvisioningSuspendedError)) {
          setStatus('failed', visibleError(error))
        } else if (!isDeviceProvisioningSuspended()) {
          retry()
        }
      })
  }, [checkLink, getToken, isLoaded, isSignedIn, retry, session, setStatus, signOut])

  useEffect(() => {
    if (!isLoaded || isSignedIn) return
    resumeDeviceProvisioning()
    const settle = () => {
      const credential = readDeviceCredential(getDeviceCredentialState)
      if (credential.status?.state === 'rejected') clearDeviceCredential()
      setStatus(credential.status?.state === 'ready' ? 'ready' : 'idle')
    }
    settle()
    const subscription = addAppStatusListener(settle)
    return () => subscription.remove()
  }, [isLoaded, isSignedIn, setStatus])

  useEffect(() => {
    tryProvision()
  }, [retryRequestId, tryProvision])

  useEffect(() => {
    if (!isSignedIn) return
    const subscription = addAppStatusListener(tryProvision)
    return () => subscription.remove()
  }, [isSignedIn, tryProvision])

  const resolveSwitch = async (action: () => Promise<void>, failure: string) => {
    setSwitching(true)
    setSwitchError(null)
    try {
      await action()
      setSwitchSessionId(null)
    } catch {
      setSwitchError(failure)
    } finally {
      setSwitching(false)
    }
  }

  const switchAccount = () =>
    resolveSwitch(async () => {
      await revokeDeviceCredential()
      retry()
    }, 'Could not switch accounts. Check your connection and try again.')

  const keepLinkedAccount = () =>
    resolveSwitch(() => signOut(), 'Could not cancel the new login. Try again.')

  return (
    <ConfirmModal
      visible={sessionId !== null && switchSessionId === sessionId}
      title="Switch account?"
      message={`This phone is linked to ${linkedNick ?? 'another account'}. Switching stops sync for that account and turns off ride sync. Boards and rides already on this phone stay here and are not uploaded to the new account.`}
      confirmLabel="Switch"
      loading={switching}
      error={switchError}
      onConfirm={switchAccount}
      onCancel={() => void keepLinkedAccount()}
    />
  )
}

function linkedAccountId(): string | null {
  const credential = readDeviceCredential(getDeviceCredentialState).status
  return credential?.state === 'ready' ? credential.accountId : null
}

function provisioningSteps(getToken: () => Promise<string | null>): DeviceProvisioningSteps {
  return {
    getToken,
    exchange: async (clerkToken) =>
      exchangeDeviceToken({ serverUrl: SERVER_URL, clerkToken, appVersion: installedAppVersion() }),
    install: (body) => provisionDeviceCredential(SERVER_URL, body.deviceToken, body.accountId),
  }
}

function visibleError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.replace(/\s+/g, ' ').trim().slice(0, 160) || 'Unknown error'
}
