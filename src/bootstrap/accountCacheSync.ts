import { getDeviceCredentialState } from 'vescape-core'

import { useFriendRidesStore } from '@/modules/ride-together/store/friendRidesStore'
import { useRodeWithStore } from '@/modules/ride-together/store/rodeWithStore'
import { useDeviceAuthStore } from '@/modules/profile/store/deviceAuthStore'
import { useFriendsStore } from '@/modules/profile/store/friendsStore'
import { useRiderProfileStore } from '@/modules/profile/store/riderProfileStore'

function viewer(): string | null {
  try {
    const credential = getDeviceCredentialState()
    return credential.state === 'ready' ? credential.accountId : null
  } catch {
    return null
  }
}

let previous = viewer()
useDeviceAuthStore.subscribe(() => {
  const current = viewer()
  if (current === previous) return
  previous = current
  useFriendRidesStore.getState().clear()
  useRodeWithStore.getState().clear()
  useFriendsStore.getState().clear()
  useRiderProfileStore.getState().clear()
})
