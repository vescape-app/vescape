import { useEffect } from 'react'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { setVirtualHubOverrideUrl } from 'vescape-core'

import { parseHubUrl } from '@/modules/diagnostics/lib/virtualHub'

export default function VirtualHubLink() {
  const { url } = useLocalSearchParams<{ url?: string | string[] }>()
  const router = useRouter()

  useEffect(() => {
    if (__DEV__ && typeof url === 'string') {
      const input = parseHubUrl(url)
      if ('url' in input && input.url) {
        const settings = setVirtualHubOverrideUrl(input.url)
        console.log(`[virtual-hub] using ${settings.url ?? 'nothing'}`)
      }
    }
    if (router.canDismiss()) router.dismissAll()
    router.replace('/')
  }, [url, router])

  return null
}
