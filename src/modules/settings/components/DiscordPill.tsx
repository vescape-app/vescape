import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import { ArrowUpRightIcon, DiscordLogoIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { openExternalUrl } from '@/components/base/openExternalUrl'
import { Text } from '@/components/base/Text'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { theme } from '@/constants/theme'
import { useResolvedNeutralColors } from '@/hooks/useTheme'

const DISCORD_INVITE_URL = 'https://discord.gg/Z2YK5GRD4j'
const DISCORD_CHANNEL_URL = 'https://discord.com/channels/846794200308908065/1557366323397529630'

export function DiscordPill() {
  const [open, setOpen] = useState(false)
  const accent = theme.palette.violet.color
  const neutral = useResolvedNeutralColors()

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
              <Text style={styles.stepNumber}>1</Text>
            </View>
            <View style={styles.stepBody}>
              <Text style={[styles.stepText, { color: neutral.textSecondary }]}>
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

          <View style={[styles.stepDivider, { backgroundColor: neutral.border }]} />

          <View style={styles.step}>
            <View style={styles.stepBadge}>
              <Text style={styles.stepNumber}>2</Text>
            </View>
            <View style={styles.stepBody}>
              <Text style={[styles.stepText, { color: neutral.textSecondary }]}>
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

const styles = StyleSheet.create({
  steps: {
    gap: 14,
  },
  step: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  stepBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: theme.palette.violet.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  stepNumber: {
    color: theme.palette.violet.text,
    fontSize: 12,
    fontWeight: '800',
  },
  stepBody: {
    flex: 1,
    gap: 10,
  },
  stepText: {
    fontSize: 13,
    fontWeight: '500',
    lineHeight: 19,
  },
  stepButton: {
    alignSelf: 'flex-start',
  },
  stepDivider: {
    height: StyleSheet.hairlineWidth,
  },
})
