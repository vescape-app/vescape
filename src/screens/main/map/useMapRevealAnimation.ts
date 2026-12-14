import { useCallback, useRef, useState } from 'react'
import { Animated } from 'react-native'

export function useMapRevealAnimation() {
  const [mapOpacity] = useState(() => new Animated.Value(0))
  const [mapRevealed, setMapRevealed] = useState(false)
  const revealStarted = useRef(false)

  const revealMap = useCallback(() => {
    if (revealStarted.current) return
    revealStarted.current = true
    Animated.timing(mapOpacity, {
      toValue: 1,
      duration: 200,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setMapRevealed(true)
      else revealStarted.current = false
    })
  }, [mapOpacity])

  return { mapOpacity, mapRevealed, revealMap }
}
