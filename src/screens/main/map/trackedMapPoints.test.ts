import { expect, test } from 'bun:test'

test('rider and target offscreen arrows are omitted beyond 50 km', () => {
  const script = `
    import { expect, mock } from 'bun:test'
    const StubIcon = () => null
    mock.module('react-native', () => ({ View: StubIcon }))
    mock.module('phosphor-react-native', () => ({ CrosshairSimpleIcon: StubIcon }))
    mock.module('@/modules/map-points/constants/mapPointIcons', () => ({
      getMapPointKindIcon: () => StubIcon,
      getPlaceCategoryIcon: () => StubIcon,
    }))
    mock.module('@/modules/map/lib/placeIcons', () => ({
      getPlaceIconMeta: () => ({ icon: StubIcon }),
    }))
    mock.module('@/screens/main/map/offscreenMapIndicators', () => ({
      DESTINATION_POINT_COLOR: 'green',
      DESTINATION_POINT_TEXT_COLOR: 'green',
      GPS_POINT_COLOR: 'blue',
    }))
    const { buildRiderPoints, buildRiderTargetPoints } = await import('./src/screens/main/map/trackedMapPoints')

    const OWN = { latitude: 50.0619, longitude: 19.9368 }
    const NORTH_M = 1 / 111_320
    const makeRider = (id, metersNorth, targetMetersNorth) => ({
      id,
      name: id,
      presence: {
        lat: OWN.latitude + metersNorth * NORTH_M,
        lng: OWN.longitude,
        ...(targetMetersNorth != null
          ? { target: { lat: OWN.latitude + targetMetersNorth * NORTH_M, lng: OWN.longitude } }
          : {}),
      },
      trail: null,
      stale: false,
      away: false,
      lastSeen: 0,
      isSelf: false,
    })

    const points = buildRiderPoints(
      [makeRider('near', 10_000), makeRider('edge', 49_500), makeRider('far', 55_000)],
      undefined,
      OWN,
    )
    expect(points.map((point) => point.id)).toEqual(['rider-near', 'rider-edge'])

    const targets = buildRiderTargetPoints(
      [
        makeRider('near', 5_000, 12_000),
        makeRider('far-target', 5_000, 60_000),
        makeRider('far-rider', 60_000, 10_000),
      ],
      undefined,
      OWN,
    )
    expect(targets.map((point) => point.id)).toEqual(['rider-target-near'])
  `
  const result = Bun.spawnSync(
    [process.execPath, '--preload', './testSetup.ts', '--eval', script],
    {
      cwd: process.cwd(),
      stdout: 'pipe',
      stderr: 'pipe',
    },
  )
  expect(result.stderr.toString()).toBe('')
  expect(result.exitCode).toBe(0)
})
