import { useRouter, type Href } from 'expo-router'
import { ArrowLeftIcon } from 'phosphor-react-native'

import { IconButton } from '@/components/base/IconButton'

export function HeaderBackButton({ fallback, onPress }: { fallback?: Href; onPress?: () => void }) {
  const router = useRouter()
  return (
    <IconButton
      testID="header-back"
      icon={ArrowLeftIcon}
      accessibilityLabel="Back"
      onPress={() => {
        if (onPress) onPress()
        else if (fallback && !router.canGoBack()) router.replace(fallback)
        else router.back()
      }}
    />
  )
}
