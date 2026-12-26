import { AppState } from 'react-native'
import { create } from 'zustand'

import { addLegalPoliciesListener, getLegalPolicies, type LegalPolicyDocument } from 'vescape-core'

export const useLegalPolicyStore = create<LegalPolicyDocument>(() => getLegalPolicies())

export function startLegalPoliciesSync(): () => void {
  const sub = addLegalPoliciesListener((event) => useLegalPolicyStore.setState(event.document))
  const appStateSub = AppState.addEventListener('change', (nextState) => {
    if (nextState === 'active') useLegalPolicyStore.setState(getLegalPolicies())
  })
  return () => {
    sub.remove()
    appStateSub.remove()
  }
}
