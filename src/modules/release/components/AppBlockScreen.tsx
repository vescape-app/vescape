import { Modal, ScrollView, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { ArrowFatLinesUpIcon, ArrowRightIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { Markdown } from '@/components/base/Markdown'
import { Text } from '@/components/base/Text'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

interface AppBlockScreenProps {
  message: string
  installedVersion: string
  latestVersion: string
  onUpdate: () => void
}

export function AppBlockScreen({
  message,
  installedVersion,
  latestVersion,
  onUpdate,
}: AppBlockScreenProps) {
  const styles = useStyles()
  return (
    <Modal
      visible
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={() => {}}
    >
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <View style={styles.badge}>
            <ArrowFatLinesUpIcon size={28} color={theme.status.upgrade.color} weight="bold" />
          </View>
          <Text style={styles.title}>Update required</Text>
          <View style={styles.versions}>
            <Text variant="body" tone="muted">
              v{installedVersion}
            </Text>
            <ArrowRightIcon
              size={theme.iconSize.sm}
              color={theme.neutral.textMuted}
              weight="bold"
            />
            <Text variant="body" tone="purple" weight="700">
              v{latestVersion}
            </Text>
          </View>
        </View>
        <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
          <Markdown align="center">{message}</Markdown>
        </ScrollView>
        <Button
          label="Update Vescape"
          variant="tune"
          icon={ArrowFatLinesUpIcon}
          onPress={onUpdate}
        />
      </SafeAreaView>
    </Modal>
  )
}

const useStyles = createThemedStyles((t) => ({
  container: {
    flex: 1,
    backgroundColor: t.neutral.bg,
    padding: theme.space.xl,
    gap: 20,
  },
  header: {
    alignItems: 'center',
    gap: 14,
    paddingTop: theme.space.xl,
  },
  badge: {
    width: 60,
    height: 60,
    borderRadius: theme.radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.status.upgrade.bg,
    borderWidth: 1,
    borderColor: t.status.upgrade.border,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
  versions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
  },
  body: {
    flex: 1,
  },
  bodyContent: {
    paddingBottom: theme.space.md,
  },
}))
