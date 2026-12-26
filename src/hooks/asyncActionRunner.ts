export type ActionFailure = string | ((error: unknown) => string | null)

export interface AsyncActionState<K extends string> {
  pendingKeys: readonly K[]
  error: string | null
}

export function createAsyncActionRunner<K extends string>(
  publish: (state: AsyncActionState<K>) => void,
) {
  let state: AsyncActionState<K> = { pendingKeys: [], error: null }
  const update = (next: AsyncActionState<K>) => {
    state = next
    publish(next)
  }
  const settle = (key: K, error: string | null) =>
    update({ pendingKeys: state.pendingKeys.filter((pending) => pending !== key), error })

  return {
    async run(
      task: () => Promise<unknown>,
      failure: ActionFailure,
      key: K = 'default' as K,
    ): Promise<boolean> {
      if (state.pendingKeys.includes(key)) return false
      update({ pendingKeys: [...state.pendingKeys, key], error: null })
      let cause: unknown
      try {
        if ((await task()) !== false) {
          settle(key, state.error)
          return true
        }
      } catch (error) {
        cause = error
        console.warn('[useAsyncAction] action failed', key, error)
      }
      settle(key, typeof failure === 'string' ? failure : failure(cause))
      return false
    },
    clearError() {
      if (state.error != null) update({ ...state, error: null })
    },
  }
}
