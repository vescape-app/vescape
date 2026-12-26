import { afterAll, expect, mock, test } from 'bun:test'
import type { LegalPoliciesEvent, LegalPolicy, LegalPolicyDocument } from 'vescape-core'

import bundled from '../../../../shared/data/legal-policies.json'

const actualCore = await import('@/../modules/vescape-core/src/index')
const actualReactNative = await import('react-native')

const bundledDocument = bundled as unknown as LegalPolicyDocument

function published(revision: number, code: string, change: Partial<LegalPolicy>) {
  return {
    revision,
    policies: bundledDocument.policies.map((policy) =>
      policy.code === code ? { ...policy, ...change } : policy,
    ),
  }
}

let nativeDocument = bundledDocument
let onLegalPolicies: (event: LegalPoliciesEvent) => void = () => {}
let onAppState: (state: string) => void = () => {}
let removed = 0
const subscription = {
  remove() {
    removed += 1
  },
}

mock.module('react-native', () => ({
  ...actualReactNative,
  AppState: {
    addEventListener: (_: string, listener: (state: string) => void) => {
      onAppState = listener
      return subscription
    },
  },
}))
mock.module('vescape-core', () => ({
  ...actualCore,
  getLegalPolicies: () => nativeDocument,
  addLegalPoliciesListener: (listener: (event: LegalPoliciesEvent) => void) => {
    onLegalPolicies = listener
    return subscription
  },
}))
afterAll(() => mock.restore())

const { useLegalPolicyStore, startLegalPoliciesSync } =
  await import('@/modules/legal/store/legalPolicyStore')

test('has the native document before the first render, then follows the active one', () => {
  expect(useLegalPolicyStore.getState()).toEqual(bundledDocument)

  const stop = startLegalPoliciesSync()
  nativeDocument = published(2, 'BE', { status: 'restricted' })
  onLegalPolicies({ document: nativeDocument })
  expect(useLegalPolicyStore.getState()).toEqual(nativeDocument)

  nativeDocument = published(3, 'BE', { status: 'notRoadLegal' })
  onAppState('background')
  expect(useLegalPolicyStore.getState().revision).toBe(2)
  onAppState('active')
  expect(useLegalPolicyStore.getState()).toEqual(nativeDocument)

  stop()
  expect(removed).toBe(2)
})
