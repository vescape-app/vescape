import { FlatList, type FlatListProps } from 'react-native'

import { usePageScroll } from '@/components/base/usePageScroll'

export function PageFlatList<Item>({ contentContainerStyle, ...props }: FlatListProps<Item>) {
  const { headerHeight, scrollProps } = usePageScroll(contentContainerStyle)
  return <FlatList {...props} {...scrollProps} progressViewOffset={headerHeight} />
}
