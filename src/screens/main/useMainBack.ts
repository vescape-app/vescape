import { useFocusEffect } from 'expo-router'
import { useCallback, useRef } from 'react'
import { BackHandler, ToastAndroid } from 'react-native'
import { exitApp } from 'vescape-core'

import { cancelTrim } from '@/screens/main/history/favoriteReview'
import { exitHistory } from '@/screens/main/history/historySession'
import { decideBack, type BackAction } from '@/screens/main/mainBack'
import { exitMapMode, returnToLive, type MapRef } from '@/screens/main/mainMode'
import { useMainScreenStore } from '@/screens/main/mainScreenStore'
import { dismissTopMapPanel } from '@/screens/main/map/mapPanel'

const EXIT_WINDOW_MS = 2000

export function useMainBack(mapRef: MapRef) {
  const exitArmedRef = useRef(false)

  useFocusEffect(
    useCallback(() => {
      const perform: Record<BackAction, () => void> = {
        closePanel: () => dismissTopMapPanel(mapRef),
        exitMap: () => exitMapMode(mapRef),
        returnToLive: () => returnToLive(mapRef),
        cancelTrim: () => void cancelTrim(),
        exitHistory: () => exitHistory(mapRef),
        exitApp,
        warnExit: () => {
          exitArmedRef.current = true
          ToastAndroid.show('Press back again to exit', ToastAndroid.SHORT)
          setTimeout(() => {
            exitArmedRef.current = false
          }, EXIT_WINDOW_MS)
        },
      }
      const handler = BackHandler.addEventListener('hardwareBackPress', () => {
        const { mode, mapPanel, trimRange } = useMainScreenStore.getState()
        const action = decideBack({
          mode,
          panelOpen: mapPanel != null,
          trimming: trimRange != null,
          exitArmed: exitArmedRef.current,
        })
        perform[action]()
        return true
      })
      return () => handler.remove()
    }, [mapRef]),
  )
}
