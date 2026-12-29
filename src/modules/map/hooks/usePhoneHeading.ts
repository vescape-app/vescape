import { useEffect, useLayoutEffect, useRef } from 'react'
import { addVirtualHeadingListener, getVirtualHeading } from 'vescape-core'

import { useAppActive } from '@/hooks/useAppActive'
import { deviceMotionPhoneHeadingAdapter } from '@/modules/map/lib/deviceMotionPhoneHeadingAdapter'
import {
  deadBandPhoneHeading,
  startPhoneHeadingUpdates,
  type PhoneHeadingStatus,
} from '@/modules/map/lib/phoneHeading'

export function usePhoneHeading({
  active,
  onHeadingChange,
  onStatusChange,
}: {
  active: boolean
  onHeadingChange: (headingDeg: number | null) => void
  onStatusChange: (status: PhoneHeadingStatus | 'idle') => void
}) {
  const appActive = useAppActive()
  const subscribed = active && appActive
  const headingDegRef = useRef<number | null>(null)
  const callbacksRef = useRef({ onHeadingChange, onStatusChange })

  useLayoutEffect(() => {
    callbacksRef.current = { onHeadingChange, onStatusChange }
  })

  useEffect(() => {
    if (!subscribed) {
      headingDegRef.current = null
      callbacksRef.current.onHeadingChange(null)
      callbacksRef.current.onStatusChange('idle')
      return
    }

    let disposed = false
    let removeDeviceMotion: (() => void) | null = null
    let motionEpoch = 0
    let usingVirtualHeading = false

    const stopDeviceMotion = () => {
      motionEpoch += 1
      removeDeviceMotion?.()
      removeDeviceMotion = null
    }

    const startDeviceMotion = () => {
      if (removeDeviceMotion != null) return
      const epoch = ++motionEpoch
      void startPhoneHeadingUpdates(deviceMotionPhoneHeadingAdapter, (rawHeadingDeg) => {
        if (disposed || epoch !== motionEpoch) return
        const headingDeg = deadBandPhoneHeading(headingDegRef.current, rawHeadingDeg)
        if (headingDeg === headingDegRef.current) return
        headingDegRef.current = headingDeg
        callbacksRef.current.onHeadingChange(headingDeg)
      }).then((subscription) => {
        if (disposed || epoch !== motionEpoch) {
          subscription.remove()
          return
        }
        removeDeviceMotion = subscription.remove
        callbacksRef.current.onStatusChange(subscription.status)
      })
    }

    const applyVirtualHeading = (headingDeg: number | null) => {
      if (disposed) return
      if (headingDeg != null && Number.isFinite(headingDeg)) {
        stopDeviceMotion()
        if (!usingVirtualHeading) {
          usingVirtualHeading = true
          callbacksRef.current.onStatusChange('ready')
        }
        const normalized = ((headingDeg % 360) + 360) % 360
        if (normalized !== headingDegRef.current) {
          headingDegRef.current = normalized
          callbacksRef.current.onHeadingChange(normalized)
        }
        return
      }
      if (usingVirtualHeading) {
        usingVirtualHeading = false
        headingDegRef.current = null
        callbacksRef.current.onHeadingChange(null)
        startDeviceMotion()
        return
      }
      if (removeDeviceMotion == null) {
        startDeviceMotion()
      }
    }

    const virtualSub = addVirtualHeadingListener((event) => {
      applyVirtualHeading(event.headingDeg)
    })
    applyVirtualHeading(getVirtualHeading())

    return () => {
      disposed = true
      virtualSub.remove()
      stopDeviceMotion()
    }
  }, [subscribed])
}
