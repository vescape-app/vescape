import { useEffect } from 'react'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { setVirtualHubOverrideUrl } from 'vescape-core'

import { isHubUrl, normalizeHubUrl } from '@/modules/diagnostics/lib/virtualHub'

export default function VirtualHubLink() {
  const { url } = useLocalSearchParams<{ url?: string }>()
  const router = useRouter()

  useEffect(() => {
    const hubUrl = url ? normalizeHubUrl(url) : null
    if (__DEV__ && hubUrl && isHubUrl(hubUrl)) {
      const settings = setVirtualHubOverrideUrl(hubUrl)
      console.log(`[virtual-hub] using ${settings.url ?? 'nothing'}`)
    }
    if (router.canDismiss()) router.dismissAll()
    router.replace('/')
  }, [url, router])

  return null
}
