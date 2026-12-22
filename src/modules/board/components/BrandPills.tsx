import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import type { ActiveTheme } from '@/components/controls/pillSelectorShared'
import { theme, type ThemeColor } from '@/constants/theme'
import type { BoardPresetBrand, RailBrand } from '@/modules/board/lib/boardPresets'

const ALL_BRANDS = 'All'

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
  color,
  testIDPrefix,
}: {
  brands: readonly T[]
  brand: T | null
  onChange: (brand: T | null) => void
  color: ActiveTheme
  testIDPrefix: string
}) {
  return (
    <PillSelector activeId={brand ?? ALL_BRANDS}>
      <PillSelectorItem
        id={ALL_BRANDS}
        label={ALL_BRANDS}
        labelBehavior="always"
        color={color}
        inactiveTone="full"
        onPress={() => onChange(null)}
        testID={`${testIDPrefix}-all`}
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
