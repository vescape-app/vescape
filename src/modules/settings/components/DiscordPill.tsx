import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { ArrowUpRightIcon, DiscordLogoIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { openExternalUrl } from '@/components/base/openExternalUrl'
import { Text } from '@/components/base/Text'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'

const DISCORD_INVITE_URL = 'https://discord.gg/Z2YK5GRD4j'
const DISCORD_CHANNEL_URL = 'https://discord.com/channels/846794200308908065/1557366323397529630'

export function DiscordPill() {
  const [open, setOpen] = useState(false)
  const accent = theme.palette.violet.color
  const styles = useStyles()

  return (
    <>
      <Button
        testID="discord-pill"
        label="Join Discord"
        icon={DiscordLogoIcon}
        iconColor={accent}
        iconWeight="duotone"
        variant="primary"
        size="lg"
        onPress={() => setOpen(true)}
      />

      <FadeCardModal
        visible={open}
        onRequestClose={() => setOpen(false)}
        title="Vescape on Discord"
        titleIcon={DiscordLogoIcon}
        titleIconColor={accent}
        titleIconWeight="bold"
      >
        <View style={styles.steps}>
          <View style={styles.step}>
            <View style={styles.stepBadge}>
              <Text variant="hint" tone="violet" weight="800">
                1
              </Text>
            </View>
            <View style={styles.stepBody}>
              <Text variant="paragraph" tone="secondary">
                Join Vescify, Onewheel VESC conversions.
              </Text>
              <Button
                label="Join the server"
                icon={ArrowUpRightIcon}
                iconPosition="right"
                accent={accent}
                onPress={() => openExternalUrl(DISCORD_INVITE_URL, 'discord_invite_link')}
                style={styles.stepButton}
              />
            </View>
          </View>

          <View style={styles.stepDivider} />

          <View style={styles.step}>
            <View style={styles.stepBadge}>
              <Text variant="hint" tone="violet" weight="800">
                2
              </Text>
            </View>
            <View style={styles.stepBody}>
              <Text variant="paragraph" tone="secondary">
                Once you&apos;ve joined, head to the Vescape channel for questions and feedback.
              </Text>
              <Button
                label="Open Vescape channel"
                icon={ArrowUpRightIcon}
                iconPosition="right"
                variant="primary"
                onPress={() => openExternalUrl(DISCORD_CHANNEL_URL, 'discord_channel_link')}
                style={styles.stepButton}
              />
            </View>
          </View>
        </View>
      </FadeCardModal>
    </>
  )
}

const useStyles = createThemedStyles((t) => ({
  steps: {
    gap: 14,
  },
  step: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: theme.space.md,
  },
  stepBadge: {
    width: 24,
    height: 24,
    borderRadius: theme.radius.pill,
    borderWidth: 1.5,
    borderColor: t.palette.violet.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepBody: {
    flex: 1,
    gap: 10,
  },
  stepButton: {
    alignSelf: 'flex-start',
  },
  stepDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: t.neutral.border,
  },
}))
