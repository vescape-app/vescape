import { useState } from 'react'
import { FlatList, View } from 'react-native'
import { CaretDownIcon, CheckIcon } from 'phosphor-react-native'

import { Text } from '@/components/base/Text'
import { Touchable } from '@/components/base/Touchable'
import { inputBase } from '@/components/forms/Input'
import { FadeCardModal } from '@/components/modals/FadeCardModal'
import { theme } from '@/constants/theme'
import { createThemedStyles } from '@/hooks/createThemedStyles'
import { useResolvedControlColors } from '@/hooks/useTheme'
import {
  COUNTRIES,
  countryByCode,
  countryFlag,
  type Country,
} from '@/modules/profile/lib/countries'

const ROW_HEIGHT = 48
const NO_COUNTRY: Country = { code: '', name: 'No country' }
const ROWS = [NO_COUNTRY, ...COUNTRIES]

export function CountryPicker({
  value,
  onChange,
}: {
  value: string
  onChange: (code: string) => void
}) {
  const styles = useStyles()
  const [open, setOpen] = useState(false)
  const control = useResolvedControlColors()
  const country = countryByCode(value)
  const selectedIndex = Math.max(
    0,
    ROWS.findIndex((row) => row.code === (country?.code ?? '')),
  )

  return (
    <>
      <Touchable
        style={styles.trigger}
        onPress={() => setOpen(true)}
        accessibilityLabel={`Country, ${country?.name ?? 'none'}`}
      >
        <Text style={styles.flag}>{country ? countryFlag(country.code) : '🏳️'}</Text>
        <Text
          numberOfLines={1}
          variant="label"
          style={[styles.name, { color: country ? control.text : control.textMuted }]}
        >
          {country?.name ?? 'No country'}
        </Text>
        <CaretDownIcon size={theme.iconSize.sm} color={control.textMuted} weight="bold" />
      </Touchable>

      <FadeCardModal
        visible={open}
        onRequestClose={() => setOpen(false)}
        title="Country"
        showClose
        scrollable={false}
      >
        <FlatList
          style={styles.list}
          data={ROWS}
          keyExtractor={(row) => row.code || 'none'}
          initialScrollIndex={Math.max(0, selectedIndex - 3)}
          getItemLayout={(_, index) => ({ length: ROW_HEIGHT, offset: ROW_HEIGHT * index, index })}
          renderItem={({ item, index }) => {
            const selected = index === selectedIndex
            return (
              <Touchable
                style={[styles.row, selected && styles.rowSelected]}
                selected={selected}
                onPress={() => {
                  onChange(item.code)
                  setOpen(false)
                }}
                accessibilityRole="menuitem"
              >
                <Text style={styles.flag}>{item.code ? countryFlag(item.code) : '🏳️'}</Text>
                <Text
                  variant="label"
                  weight={selected ? '700' : '500'}
                  numberOfLines={1}
                  style={styles.name}
                >
                  {item.name}
                </Text>
                {selected ? (
                  <CheckIcon
                    size={theme.iconSize.sm}
                    color={theme.palette.sky.color}
                    weight="bold"
                  />
                ) : (
                  <View style={styles.checkSpace} />
                )}
              </Touchable>
            )
          }}
        />
      </FadeCardModal>
    </>
  )
}

const useStyles = createThemedStyles((t) => ({
  trigger: {
    ...inputBase,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    backgroundColor: t.control.background,
    borderColor: t.control.border,
  },
  name: {
    flex: 1,
  },
  flag: {
    fontSize: 18,
  },
  list: {
    maxHeight: 420,
  },
  row: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.md,
    paddingHorizontal: theme.space.md,
    borderRadius: theme.radius.sm,
  },
  rowSelected: {
    backgroundColor: t.neutral.surfaceDeep,
  },
  checkSpace: {
    width: theme.iconSize.sm,
  },
}))
