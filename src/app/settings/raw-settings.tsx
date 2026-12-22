import { PageScrollView } from '@/components/base/PageScrollView'
import { useMemo } from 'react'
import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { BracketsCurlyIcon, GearSixIcon, LightningIcon } from 'phosphor-react-native'

import { IconHero } from '@/components/settings/IconHero'
import { RawSection } from '@/components/settings/RawSection'
import { theme } from '@/constants/theme'
import { useBoardStore } from '@/modules/board/store/boardStore'
import { useSettingsStore } from '@/modules/settings/store/settingsStore'
import type { TrioIcons } from '@/components/base/IconTrio'

const RAW_SETTINGS_ICONS: TrioIcons = [
  { icon: GearSixIcon, accent: 'sky' },
  { icon: BracketsCurlyIcon, accent: 'violet' },
  { icon: LightningIcon, accent: 'amber' },
]

const APP_STORE_OMIT = new Set(['loaded', 'load', 'set', 'setCompanionPresence'])

function pickData(source: Record<string, unknown>, omit: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(source)) {
    if (omit.has(key) || typeof value === 'function') continue
    out[key] = value
  }
  return out
}

export default function RawSettingsScreen() {
  const settingsState = useSettingsStore()
  const boards = useBoardStore((s) => s.boards)
  const activeBoardId = useBoardStore((s) => s.activeBoardId)

  const appData = useMemo(
    () => pickData(settingsState as unknown as Record<string, unknown>, APP_STORE_OMIT),
    [settingsState],
  )
  const activeBoard = useMemo(
    () => boards.find((b) => b.id === activeBoardId) ?? null,
    [boards, activeBoardId],
  )

  return (
    <SafeAreaView style={styles.container} edges={[]}>
      <PageScrollView contentContainerStyle={styles.content}>
        <IconHero
          icons={RAW_SETTINGS_ICONS}
          description="Raw app settings and current board record, exactly as stored."
        />

        <RawSection title="App settings" data={appData} exportName="app-settings" />

        <RawSection
          title={activeBoard ? `Active board · ${activeBoard.name}` : 'Active board'}
          data={activeBoard}
          exportName="board"
          empty="No board selected"
        />
      </PageScrollView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: theme.neutral.bg,
  },
  content: {
    padding: 16,
    gap: 8,
  },
})
