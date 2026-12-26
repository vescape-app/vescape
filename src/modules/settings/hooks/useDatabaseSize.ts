import { getDatabaseSizeBytes } from 'vescape-core'

import { useAsyncRead } from '@/hooks/useAsyncRead'

export function useDatabaseSize() {
  const { value, error, reload } = useAsyncRead<number | null>(getDatabaseSizeBytes, null, 'size')
  return {
    bytes: value,
    error: error ? 'Database size could not be read.' : null,
    refresh: reload,
  }
}
