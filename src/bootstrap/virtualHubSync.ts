import { TurboModuleRegistry, type TurboModule } from 'react-native'
import { setVirtualHubMetroHost } from 'vescape-core'

import { metroHostOf } from '@/modules/diagnostics/lib/virtualHub'

interface SourceCodeModule extends TurboModule {
  getConstants(): { scriptURL: string | null }
}

export function startVirtualHubSync(): void {
  if (!__DEV__) return
  const scriptUrl =
    TurboModuleRegistry.get<SourceCodeModule>('SourceCode')?.getConstants().scriptURL
  setVirtualHubMetroHost(metroHostOf(scriptUrl))
}
