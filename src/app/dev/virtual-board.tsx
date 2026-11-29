import { useEffect } from 'react'
import { useLocalSearchParams, useRouter } from 'expo-router'
import type { VirtualBoardHardware } from 'vescape-core'
import { startVirtualBoard } from 'vescape-core'

async function connectVirtualBoard(url: string, token: string) {
  const query = `token=${encodeURIComponent(token)}`
  const response = await fetch(`${url}/api/hardware?${query}`)
  if (!response.ok) throw new Error(`Virtual Board refused the app: HTTP ${response.status}`)
  const hardware = (await response.json()) as VirtualBoardHardware
  await startVirtualBoard({ url, token, hardware })
  console.log(`[virtual-board] linked to ${url}`)
}

export default function VirtualBoardLink() {
  const { url, token } = useLocalSearchParams<{ url: string; token: string }>()
  const router = useRouter()

  useEffect(() => {
    if (__DEV__ && url && token) {
      connectVirtualBoard(url.replace(/\/$/, ''), token).catch((error: unknown) =>
        console.warn('[virtual-board] failed', error),
      )
    }
    if (router.canDismiss()) router.dismissAll()
    router.replace('/')
  }, [url, token, router])

  return null
}
