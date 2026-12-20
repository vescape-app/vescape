import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { ArrowRightIcon, ArrowUpRightIcon, DiscordLogoIcon } from 'phosphor-react-native'

import { Button } from '@/components/base/Button'
import { openExternalUrl } from '@/components/base/openExternalUrl'
import { Text } from '@/components/base/Text'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { theme } from '@/constants/theme'
import {
  useColoredAction,
  useColoredActionForeground,
  useResolvedNeutralColors,
} from '@/hooks/useTheme'

const DISCORD_INVITE_URL = 'https://discord.gg/u2B4cNduT'
const DISCORD_CHANNEL_URL = 'https://discord.com/channels/846794200308908065/1557366323397529630'

export function DiscordPill() {
  const [open, setOpen] = useState(false)
  const accent = theme.palette.violet.color
  const backgroundColor = useColoredAction(accent)
  const foreground = useColoredActionForeground(accent)
  const neutral = useResolvedNeutralColors()

  return (
    <>
      <Pressable
        style={({ pressed }) => [
          styles.pill,
          { backgroundColor, borderColor: foreground },
          pressed && { opacity: theme.interaction.pressedOpacity },
        ]}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Join our Discord"
        testID="discord-pill"
      >
        <DiscordLogoIcon size={18} color={foreground} weight="duotone" />
        <Text style={[styles.pillLabel, { color: foreground }]} numberOfLines={1}>
          Join our Discord
        </Text>
        <ArrowRightIcon size={14} color={foreground} weight="bold" />
      </Pressable>

      <FadeCardModal
        visible={open}
        onDismiss={() => setOpen(false)}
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
  pill: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 40,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillLabel: {
    fontSize: 13,
    fontWeight: '700',
  },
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
