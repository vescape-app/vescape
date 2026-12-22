export interface UpstreamRepo {
  id: string
  url: string
}

export type GitRef = { branch: string } | { tag: string } | { commit: string }

export interface SourceEntry {
  id: string
  vendor: string
  repo: UpstreamRepo
  ref: GitRef
}

export type FirmwareEntry = SourceEntry

export type PackageEntry = SourceEntry

export interface FirmwarePair {
  firmware: FirmwareEntry
  pkg: PackageEntry
}

export const VEDDERB_BLDC: UpstreamRepo = {
  id: 'vedderb-bldc',
  url: 'https://github.com/vedderb/bldc',
}

export const LUKASH_REFLOAT: UpstreamRepo = {
  id: 'lukash-refloat',
  url: 'https://github.com/lukash/refloat',
}

const stockFirmware = (version: string): FirmwareEntry => ({
  id: version,
  vendor: 'vedderb',
  repo: VEDDERB_BLDC,
  ref: { branch: `release_${version.replace('.', '_')}` },
})

const stockRefloat = (version: string): PackageEntry => ({
  id: `refloat-${version}`,
  vendor: 'lukash',
  repo: LUKASH_REFLOAT,
  ref: { tag: `v${version}` },
})

const prereleaseFirmware = (version: string, commit: string): FirmwareEntry => ({
  id: version,
  vendor: 'vedderb',
  repo: VEDDERB_BLDC,
  ref: { commit },
})

export const FIRMWARE: readonly FirmwareEntry[] = [
  stockFirmware('6.02'),
  stockFirmware('6.05'),
  stockFirmware('6.06'),
  stockFirmware('7.00'),
  prereleaseFirmware('8.00', 'fac9bbe9ae3473e1548ba99b3806b00cc237e585'),
]

export const PACKAGES: readonly PackageEntry[] = [
  stockRefloat('1.2.3'),
  stockRefloat('1.2.4-beta1'),
  stockRefloat('1.3.1'),
  stockRefloat('1.3.2-beta1'),
]

export const DEFAULT_PACKAGE_ID = 'refloat-1.3.1'

export function firmwareEntry(id: string): FirmwareEntry {
  const entry = FIRMWARE.find((candidate) => candidate.id === id)
  if (!entry)
    throw new Error(`Unknown firmware ${id}; known: ${FIRMWARE.map((f) => f.id).join(', ')}`)
  return entry
}

export function packageEntry(id: string): PackageEntry {
  const entry = PACKAGES.find((candidate) => candidate.id === id)
  if (!entry)
    throw new Error(`Unknown package ${id}; known: ${PACKAGES.map((p) => p.id).join(', ')}`)
  return entry
}

export function manifestPairs(): FirmwarePair[] {
  return FIRMWARE.flatMap((firmware) => PACKAGES.map((pkg) => ({ firmware, pkg })))
}
