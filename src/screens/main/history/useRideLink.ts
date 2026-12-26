import { router, useLocalSearchParams } from 'expo-router'
import { useEffect, useRef } from 'react'
import { getRideSession } from 'vescape-core'

import { CLEARED_RIDE_LINK_PARAMS, parseRideLink } from '@/navigation/links'
import { openRide } from '@/screens/main/history/historySession'

export function useRideLink() {
  const rideLink = parseRideLink(useLocalSearchParams())
  const rideId = rideLink?.rideId
  const focus = rideLink?.focus ?? undefined
  const latestRequest = useRef(0)

  useEffect(() => {
    if (!rideId) return
    router.setParams(CLEARED_RIDE_LINK_PARAMS)
    const request = ++latestRequest.current
    getRideSession(rideId)
      .then((session) => {
        if (request !== latestRequest.current) return
        if (session) openRide(session, focus)
        else console.warn('[main] linked ride no longer exists', rideId)
      })
      .catch((error: unknown) => console.warn('[main] could not open linked ride', error))
  }, [focus, rideId])

  useEffect(
    () => () => {
      latestRequest.current += 1
    },
    [],
  )
}
