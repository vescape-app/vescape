import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import type { ActiveTheme } from '@/components/controls/pillSelectorShared'
import { theme, type ThemeColor } from '@/constants/theme'
import type { BoardPresetBrand, RailBrand } from '@/modules/board/lib/boardPresets'

const NO_BRAND = 'no-brand'

const BRAND_COLORS: Record<BoardPresetBrand | RailBrand, ActiveTheme> = {
  Fungineers: brandTheme(theme.boardBrand.fungineers),
  Floatwheel: brandTheme(theme.boardBrand.floatwheel),
  'Lenco Solutions': brandTheme(theme.boardBrand.lenco),
  GoSmilo: brandTheme(theme.boardBrand.gosmilo),
  'Future Motion': brandTheme(theme.boardBrand.futureMotion),
  'The Float Life': brandTheme(theme.boardBrand.theFloatLife),
  Floatboxx: brandTheme(theme.control.textMuted),
}

function brandTheme(color: ThemeColor): ActiveTheme {
  return { color, border: color, bg: theme.alpha(color, 0.12) }
}

export function BrandPills<T extends BoardPresetBrand | RailBrand>({
  brands,
  brand,
  onChange,
  noBrandLabel = 'All',
  color,
  testIDPrefix,
}: {
  brands: readonly T[]
  brand: T | null
  onChange: (brand: T | null) => void
  noBrandLabel?: string
  color: ActiveTheme
  testIDPrefix: string
}) {
  return (
    <PillSelector activeId={brand ?? NO_BRAND}>
      <PillSelectorItem
        id={NO_BRAND}
        label={noBrandLabel}
        labelBehavior="always"
        color={color}
        inactiveTone="full"
        onPress={() => onChange(null)}
        testID={`${testIDPrefix}-none`}
      />
      {brands.map((item) => (
        <PillSelectorItem
          key={item}
          id={item}
          label={item}
          labelBehavior="always"
          color={BRAND_COLORS[item]}
          inactiveTone="full"
          onPress={() => onChange(item)}
          testID={`${testIDPrefix}-${item}`}
        />
      ))}
    </PillSelector>
  )
}
