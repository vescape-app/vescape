import { TurboModuleRegistry, type TurboModule } from 'react-native'
import { setVirtualHubMetroHost, setVirtualHubOverrideUrl } from 'vescape-core'

import { metroHostOf } from '@/modules/diagnostics/lib/virtualHub'

interface SourceCodeModule extends TurboModule {
  getConstants(): { scriptURL: string | null }
}

const VIRTUAL_HUB_URL_ENV = process.env.EXPO_PUBLIC_VIRTUAL_HUB_URL?.trim() || null

export function startVirtualHubSync(): void {
  if (!__DEV__) return
  const scriptUrl =
    TurboModuleRegistry.get<SourceCodeModule>('SourceCode')?.getConstants().scriptURL
  setVirtualHubMetroHost(metroHostOf(scriptUrl))
  if (VIRTUAL_HUB_URL_ENV) {
    setVirtualHubOverrideUrl(VIRTUAL_HUB_URL_ENV)
  }
}
