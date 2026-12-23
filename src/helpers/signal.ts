export type SignalBand = 'strong' | 'good' | 'weak'

const STRONG_ABOVE_DBM = -60
const GOOD_ABOVE_DBM = -75
const HYSTERESIS_DB = 4

function rawBand(rssi: number): SignalBand {
  if (rssi > STRONG_ABOVE_DBM) return 'strong'
  return rssi > GOOD_ABOVE_DBM ? 'good' : 'weak'
}

export function signalBand(rssi: number, previous?: SignalBand): SignalBand {
  if (!previous) return rawBand(rssi)
  if (rawBand(rssi + HYSTERESIS_DB) === previous || rawBand(rssi - HYSTERESIS_DB) === previous) {
    return previous
  }
  return rawBand(rssi)
}
