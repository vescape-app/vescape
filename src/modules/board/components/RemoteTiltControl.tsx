import { useMemo, type RefObject } from 'react'
import { StyleSheet, type View } from 'react-native'
import type { ReadoutValue } from '@/components/base/Readout'
import { Text } from '@/components/base/Text'
import { JoystickIcon } from 'phosphor-react-native'

import { RemoteTiltPad } from '@/modules/board/components/RemoteTiltPad'
import { RemoteTiltStick } from '@/modules/board/components/RemoteTiltStick'
import { TiltModeToggle } from '@/modules/board/components/TiltModeToggle'
import { ExpandingWidget } from '@/components/widgets/ExpandingWidget'
import { theme } from '@/constants/theme'
import { useRemoteTiltControl } from '@/modules/board/hooks/useRemoteTiltControl'
import { useTiltAngleScale } from '@/modules/board/hooks/useTiltAngleScale'
import { useTiltReadout } from '@/modules/board/hooks/useTiltReadout'
import { tiltReturnScale } from '@/modules/board/lib/tiltReturnScale'
import { useTiltModeStore } from '@/modules/board/store/tiltModeStore'
import { useUserPreferences } from '@/hooks/useUserPreferences'
import type { GroundClearanceRelease } from 'vescape-core'

export function RemoteTiltControl({
  focusAnchor,
  readout,
}: {
  focusAnchor: RefObject<View | null>
  readout: ReadoutValue | null
}) {
  return (
    <ExpandingWidget
      icon={JoystickIcon}
      title="Tilt"
      accent={theme.palette.sky.color}
      body={RemoteTiltBody}
      headerAccessory={TiltModeToggle}
      surface={false}
      focusAnchor={focusAnchor}
      readout={readout}
    />
  )
}

const RELEASE_REASONS: Record<GroundClearanceRelease, string> = {
  'not-riding': 'Waiting for you to ride. Sensor tilt is off while parked.',
  'no-link': 'Sensor accessory not connected.',
  'not-calibrated': 'Sensor not calibrated for this mounting position.',
  disabled: 'Ground-clearance sensor disabled.',
  stale: 'No sensor readings. Tilt released.',
  'out-of-range': 'Sensor cannot see the ground. Tilt released.',
  'sensor-error': 'Sensor reported an error. Tilt released.',
  'board-untrusted': 'Board link is not trusted. Sensor tilt is blocked.',
  'board-stale': 'Board stopped reporting. Sensor tilt is blocked.',
  contested: 'Two calibrated sensors are enabled. Disable one to use sensor tilt.',
  'board-move': 'Board Move is using the remote input.',
  'manual-tilt': 'Finishing your tilt before the sensor takes over.',
}

function RemoteTiltBody() {
  const control = useRemoteTiltControl()
  const { canCommand, boardConnected, sensorTilt, blockedMessage } = control
  const mode = useTiltModeStore((state) => state.mode)
  const { distanceUnit } = useUserPreferences()
  const returnScale = useMemo(
    () => tiltReturnScale(mode === 'distance' ? 'distance' : 'time', distanceUnit),
    [distanceUnit, mode],
  )
  const readout = useTiltReadout({ enabled: mode === 'joystick' })
  const angleScale = useTiltAngleScale()

  const sensorNote = sensorTilt.driving
    ? 'Ground clearance sensor is controlling tilt.'
    : (sensorTilt.release && RELEASE_REASONS[sensorTilt.release]) ||
      'Ground clearance sensor is not commanding tilt.'

  return (
    <>
      {mode === 'joystick' ? (
        <RemoteTiltStick
          control={control}
          angleScale={angleScale}
          returnCaption={readout?.caption ?? null}
          readOnlyLabel={sensorTilt.bound ? sensorNote : null}
        />
      ) : (
        <RemoteTiltPad
          key={mode}
          disabled={!canCommand && !sensorTilt.bound}
          readOnly={sensorTilt.bound}
          readOnlyLabel={sensorNote}
          connected={boardConnected}
          angleScale={angleScale}
          returnScale={returnScale}
          readState={control.readState}
          onChange={control.setRemoteTilt}
          onRelease={
            mode === 'distance' ? control.releaseRemoteTiltOverDistance : control.releaseRemoteTilt
          }
          onLock={control.lockRemoteTilt}
          onCancel={control.stopRemoteTilt}
        />
      )}
      {!canCommand && !sensorTilt.bound ? (
        <Text style={styles.remoteTiltDisabled}>
          {blockedMessage ?? 'Connect board to control tilt.'}
        </Text>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  remoteTiltDisabled: {
    color: theme.neutral.textDim,
    fontSize: 12,
  },
})
