import { create } from 'zustand'

import { addLegalPoliciesListener, getLegalPolicies, type LegalPolicyDocument } from 'vescape-core'

export const useLegalPolicyStore = create<LegalPolicyDocument>(() => getLegalPolicies())

export function startLegalPoliciesSync(): () => void {
  const sub = addLegalPoliciesListener((document) => useLegalPolicyStore.setState(document))
  return () => sub.remove()
}
