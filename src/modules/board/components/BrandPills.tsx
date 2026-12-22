import { PillSelector, PillSelectorItem } from '@/components/controls/PillSelector'
import type { ActiveTheme } from '@/components/controls/pillSelectorShared'

const ALL_BRANDS = 'All'

export function BrandPills<T extends string>({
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
        onPress={() => onChange(null)}
        testID={`${testIDPrefix}-all`}
      />
      {brands.map((item) => (
        <PillSelectorItem
          key={item}
          id={item}
          label={item}
          labelBehavior="always"
          color={color}
          onPress={() => onChange(item)}
          testID={`${testIDPrefix}-${item}`}
        />
      ))}
    </PillSelector>
  )
}
