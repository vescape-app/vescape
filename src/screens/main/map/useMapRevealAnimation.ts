import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { Animated } from 'react-native'

export function useMapRevealAnimation({
  settingsLoaded,
  cameraReady,
  setCameraReady,
  centerCoordinate,
}: {
  settingsLoaded: boolean
  cameraReady: boolean
  setCameraReady: Dispatch<SetStateAction<boolean>>
  centerCoordinate: [number, number]
}) {
  const [mapRevealed, setMapRevealed] = useState(false)

  const [mapOpacity] = useState(() => new Animated.Value(0))

  useEffect(() => {
    if (mapRevealed) return
    mapOpacity.setValue(0)
    setCameraReady(false)
  }, [centerCoordinate, mapOpacity, mapRevealed, setCameraReady])

  useEffect(() => {
    if (!settingsLoaded || !cameraReady || mapRevealed) return
    Animated.timing(mapOpacity, {
      toValue: 1,
      duration: 200,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) setMapRevealed(true)
    })
  }, [cameraReady, mapOpacity, mapRevealed, settingsLoaded])

  return { mapOpacity, mapRevealed }
}
