import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'
import { Platform } from 'react-native'

import { collectEventLog, formatEventLog } from '@/modules/diagnostics/lib/eventLog'

const MIME_TYPE = 'application/x-ndjson'

export async function shareEventLog(appVersion: string): Promise<void> {
  const about = {
    app: appVersion,
    platform: Platform.OS,
    osVersion: Platform.Version,
    device:
      Platform.OS === 'android'
        ? `${Platform.constants.Manufacturer} ${Platform.constants.Model}`
        : null,
  }
  const stamp = new Date().toISOString().slice(0, 19).replaceAll(':', '-')
  const file = new File(Paths.cache, `vescape-event-log-${stamp}.jsonl`)
  file.write(formatEventLog(about, await collectEventLog()))
  await Sharing.shareAsync(file.uri, { mimeType: MIME_TYPE, dialogTitle: 'Share event log' })
}
