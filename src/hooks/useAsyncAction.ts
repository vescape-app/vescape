import { useState } from 'react'

import { createAsyncActionRunner, type AsyncActionState } from '@/hooks/asyncActionRunner'

export function useAsyncAction<K extends string = 'default'>() {
  const [state, setState] = useState<AsyncActionState<K>>({ pendingKeys: [], error: null })
  const [runner] = useState(() => createAsyncActionRunner<K>(setState))
  return {
    run: runner.run,
    clearError: runner.clearError,
    pendingKeys: state.pendingKeys,
    pending: state.pendingKeys.length > 0,
    error: state.error,
  }
}
