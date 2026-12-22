import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'

import {
  COMM_CUSTOM_APP_DATA,
  COMM_FW_VERSION,
  COMM_GET_CUSTOM_CONFIG,
  COMM_GET_CUSTOM_CONFIG_XML,
  COMM_GET_MCCONF,
  COMM_SET_CUSTOM_CONFIG,
  REFLOAT_FAULT_MODE,
  REFLOAT_GET_ALLDATA,
  REFLOAT_GET_INFO,
  REFLOAT_LIGHTS_CONTROL,
  REFLOAT_LIGHTS_CONTROL_LEGACY,
  REFLOAT_MAGIC,
  REFLOAT_RC_MOVE,
  REFLOAT_REMOTE,
  parseFwVersion,
  parseRefloatVersion,
  view,
} from '../protocol.ts'
import { buildFirmware, buildPair, compilePackageLibrary, type BuiltPair } from './builder.ts'
import { firmwareEntry, manifestPairs, packageEntry } from './manifest.ts'
import { FirmwareCrashedError, FirmwareWorker } from './worker.ts'

const ENABLED =
  (process.platform === 'darwin' || process.platform === 'linux') && process.env.VIRTUAL_FW === '1'
const BUILD_TIMEOUT_MS = 600_000
const COMM_GET_VALUES_SETUP_SELECTIVE = 51
const ODOMETER_MASK = 1 << 20
const DISTANCE_MASKS = (1 << 13) | (1 << 14)
const MCCONF_BY_FIRMWARE: Record<string, { signature: number; bytes: number }> = {
  '6.02': { signature: 776184161, bytes: 481 },
  '6.05': { signature: 1065524471, bytes: 477 },
  '6.06': { signature: 788332866, bytes: 483 },
  '7.00': { signature: 1470992211, bytes: 488 },
  '8.00': { signature: 471314414, bytes: 492 },
}
const DEG = Math.PI / 180
const XML_SLICE_BYTES = 400

const refloat = (...bytes: number[]) => Uint8Array.of(COMM_CUSTOM_APP_DATA, REFLOAT_MAGIC, ...bytes)
const int16 = (bytes: Uint8Array, offset: number, scale: number) =>
  view(bytes).getInt16(offset) / scale

async function only(worker: FirmwareWorker, payload: Uint8Array): Promise<Uint8Array> {
  const { replies } = await worker.request(payload)
  expect(replies).toHaveLength(1)
  return replies[0]
}

function configXmlRequest(length: number, offset: number): Uint8Array {
  const request = new Uint8Array(10)
  request[0] = COMM_GET_CUSTOM_CONFIG_XML
  view(request).setInt32(2, length)
  view(request).setInt32(6, offset)
  return request
}

async function readConfigXml(worker: FirmwareWorker): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let offset = 0
  let total = Number.POSITIVE_INFINITY
  while (offset < total) {
    const reply = await only(
      worker,
      configXmlRequest(Math.min(XML_SLICE_BYTES, total - offset), offset),
    )
    total = view(reply).getInt32(2)
    parts.push(reply.slice(10))
    offset = view(reply).getInt32(6) + reply.length - 10
  }
  return Uint8Array.from(parts.flatMap((part) => [...part]))
}

async function odometer(worker: FirmwareWorker): Promise<number> {
  const request = new Uint8Array(5)
  request[0] = COMM_GET_VALUES_SETUP_SELECTIVE
  view(request).setUint32(1, ODOMETER_MASK)
  const reply = await only(worker, request)
  expect(view(reply).getUint32(1)).toBe(ODOMETER_MASK)
  return view(reply).getUint32(5)
}

describe.skipIf(!ENABLED).each(manifestPairs())('firmware $firmware.id × $pkg.id', (pair) => {
  let built: BuiltPair
  let worker: FirmwareWorker

  beforeAll(async () => {
    built = await buildPair(pair)
    worker = await FirmwareWorker.start(built)
    await worker.set({
      speedMs: 5,
      erpm: 3000,
      pitchRad: 2.5 * DEG,
      rollRad: -1.5 * DEG,
      inputVoltageV: 63.2,
      tempFetC: 41.5,
      tempMotorC: 55,
      motorCurrentA: 4.2,
      inputCurrentA: 1.3,
      duty: 0.25,
      odometerM: 123456,
      distanceM: 1500,
      ampHours: 2.5,
      wattHours: 150,
      batteryLevel: 0.82,
    })
    await worker.step(2_000_000)
  }, BUILD_TIMEOUT_MS)

  afterAll(async () => {
    await worker?.stop()
  })

  test('FW_VERSION reports the built firmware version', async () => {
    const reply = await only(worker, Uint8Array.of(COMM_FW_VERSION))
    expect([reply[0], reply[1], reply[2]]).toEqual([
      COMM_FW_VERSION,
      built.firmware.major,
      built.firmware.minor,
    ])
    expect(parseFwVersion(reply)).toBe(`FW ${pair.firmware.id} · 60`)
  })

  test.skipIf(pair.firmware.id === '6.02')(
    'FW_VERSION carries the hw CRC of the package config XML',
    async () => {
      const reply = await only(worker, Uint8Array.of(COMM_FW_VERSION))
      expect(view(reply).getUint32(reply.length - 4)).toBe(
        Bun.hash.crc32(await readConfigXml(worker)),
      )
    },
  )

  test('GET_MCCONF carries the branch signature and length', async () => {
    const reply = await only(worker, Uint8Array.of(COMM_GET_MCCONF))
    const expected = MCCONF_BY_FIRMWARE[pair.firmware.id]
    expect(view(reply).getUint32(1)).toBe(expected.signature)
    expect(built.firmware.mcconfSignature).toBe(expected.signature)
    expect(reply.length - 1).toBe(expected.bytes)
  })

  test('REFLOAT_GET_INFO answers both info versions', async () => {
    const { version } = built.pkg
    const v1 = await only(worker, refloat(REFLOAT_GET_INFO))
    const v2 = await only(worker, refloat(REFLOAT_GET_INFO, 2, 0))
    expect(parseRefloatVersion(v1)).toBe(
      `Float/Refloat ${version.split('.').slice(0, 2).join('.')}`,
    )
    const reported = version.includes('-') ? version : `${version}-${version.split('.')[2]}`
    expect(parseRefloatVersion(v2)).toBe(`Refloat ${reported}`)
  })

  test('REFLOAT_GET_ALLDATA mode 3 reflects the firmware inputs', async () => {
    const reply = await only(worker, refloat(REFLOAT_GET_ALLDATA, 3))
    expect(reply.length).toBe(55)
    expect(reply[3]).toBe(3)
    expect(int16(reply, 20, 10)).toBe(2.5)
    expect(int16(reply, 23, 10)).toBe(63.2)
    expect(view(reply).getInt16(25)).toBe(3000)
    expect(int16(reply, 27, 10)).toBe(5)
    expect(reply[39] / 2).toBe(41.5)
    expect(reply[40] / 2).toBe(55)
    expect(view(reply).getUint32(42)).toBe(123456)
    expect(reply[54] / 2).toBe(82)
  })

  test('REFLOAT_GET_ALLDATA switches to fault mode 69 while the VESC faults', async () => {
    await worker.set({ fault: 2 })
    const faulted = await only(worker, refloat(REFLOAT_GET_ALLDATA, 3))
    await worker.set({ fault: 0 })
    expect([...faulted]).toEqual([
      COMM_CUSTOM_APP_DATA,
      REFLOAT_MAGIC,
      REFLOAT_GET_ALLDATA,
      REFLOAT_FAULT_MODE,
      2,
    ])
    expect((await only(worker, refloat(REFLOAT_GET_ALLDATA, 3)))[3]).toBe(3)
  })

  test('GET_CUSTOM_CONFIG_XML serves the package settings.xml', async () => {
    const blob = await readConfigXml(worker)
    const xml = inflateSync(blob.subarray(4))
    expect(xml.length).toBe(view(blob).getUint32(0))
    expect(Buffer.compare(xml, await readFile(built.pkg.settingsXml))).toBe(0)
  })

  test('GET_CUSTOM_CONFIG_XML drops malformed or out-of-range slices', async () => {
    const total = (await readConfigXml(worker)).length
    const malformed = [
      Uint8Array.of(COMM_GET_CUSTOM_CONFIG_XML, 0, 0, 0, 0, 10),
      configXmlRequest(-1, 0),
      configXmlRequest(10, -20),
      configXmlRequest(0x7fffffff, 0x7fffffff),
      configXmlRequest(1, total),
    ]
    for (const request of malformed) expect((await worker.request(request)).replies).toEqual([])
    expect(worker.alive).toBe(true)
  })

  test('SET_CUSTOM_CONFIG reports accepted, rejected and truncated writes', async () => {
    const read = async () => (await only(worker, Uint8Array.of(COMM_GET_CUSTOM_CONFIG, 0))).slice(2)
    const acksFailedWrites = built.firmware.major < 8
    const write = async (config: Uint8Array) => {
      const { replies, configWrite } = await worker.request(
        Uint8Array.from([COMM_SET_CUSTOM_CONFIG, 0, ...config]),
      )
      expect(replies.map((reply) => [...reply])).toEqual(
        configWrite === 'accepted' || acksFailedWrites ? [[COMM_SET_CUSTOM_CONFIG]] : [],
      )
      return configWrite
    }
    const original = await read()
    expect(original.length).toBe(built.pkg.configLength)
    expect(view(original).getUint32(0)).toBe(built.pkg.configSignature)

    const good = original.slice()
    view(good).setInt16(4, view(original).getInt16(4) + 35)
    expect(await write(good)).toBe('accepted')
    const afterGood = await read()
    expect(view(afterGood).getInt16(4)).toBe(view(original).getInt16(4) + 35)

    const bad = afterGood.slice()
    view(bad).setUint32(0, built.pkg.configSignature ^ 0xdeadbeef)
    view(bad).setInt16(4, 999)
    expect(await write(bad)).toBe('rejected')
    expect([...(await read())]).toEqual([...afterGood])

    const truncated = afterGood.slice(0, 8)
    view(truncated).setInt16(4, 999)
    expect(await write(truncated)).toBe('truncated')
    expect([...(await read())]).toEqual([...afterGood])
    expect((await worker.request(Uint8Array.of(COMM_GET_CUSTOM_CONFIG, 0))).configWrite).toBeNull()
  })

  test('LIGHTS_CONTROL switches lights; the legacy id goes unanswered', async () => {
    const lights = (mask: number, value: number) =>
      refloat(REFLOAT_LIGHTS_CONTROL, 0, 0, 0, mask, value)
    expect([...(await only(worker, lights(3, 3)))]).toEqual([
      COMM_CUSTOM_APP_DATA,
      REFLOAT_MAGIC,
      REFLOAT_LIGHTS_CONTROL,
      3,
    ])
    expect((await only(worker, lights(2, 0)))[3]).toBe(1)
    expect((await worker.request(refloat(REFLOAT_LIGHTS_CONTROL_LEGACY, 3, 0))).replies).toEqual([])
    expect((await only(worker, lights(1, 0)))[3]).toBe(0)
  })

  test('REMOTE and RC_MOVE reach the package without trapping', async () => {
    await worker.request(refloat(REFLOAT_REMOTE, 0, 0, 0, 0, 0))
    await worker.request(refloat(REFLOAT_RC_MOVE, 1, 10, 1, 11))
    await worker.step(100_000)
    expect(worker.alive).toBe(true)
  })

  test('GET_VALUES_SETUP_SELECTIVE answers the odometer', async () => {
    expect(await odometer(worker)).toBe(123456)
  })

  test('GET_VALUES_SETUP_SELECTIVE keeps signed and absolute distance apart', async () => {
    await worker.set({ distanceM: -1500, distanceAbsM: 2500 })
    const request = new Uint8Array(5)
    request[0] = COMM_GET_VALUES_SETUP_SELECTIVE
    view(request).setUint32(1, DISTANCE_MASKS)
    const reply = await only(worker, request)
    expect([view(reply).getInt32(5), view(reply).getInt32(9)]).toEqual([-1_500_000, 2_500_000])
  })
})

describe.skipIf(!ENABLED)('firmware worker isolation', () => {
  let built: BuiltPair
  let scratch: string

  beforeAll(async () => {
    built = await buildPair({ firmware: firmwareEntry('6.05'), pkg: packageEntry('refloat-1.3.1') })
    scratch = await mkdtemp(join(tmpdir(), 'vfw-trap-'))
  }, BUILD_TIMEOUT_MS)

  afterAll(async () => {
    if (scratch) await rm(scratch, { recursive: true, force: true })
  })

  test('two workers on one firmware library keep separate state', async () => {
    const [a, b] = await Promise.all([FirmwareWorker.start(built), FirmwareWorker.start(built)])
    try {
      await a.set({ odometerM: 1000 })
      await b.set({ odometerM: 2000 })
      expect([await odometer(a), await odometer(b)]).toEqual([1000, 2000])
    } finally {
      await Promise.all([a.stop(), b.stop()])
    }
  })

  test('a trapped VESC_IF call kills only its worker', async () => {
    const firmware = await buildFirmware(firmwareEntry('6.05'))
    const library = await compilePackageLibrary(
      {
        sources: [join(import.meta.dir, 'fixtures/trap_pkg.c')],
        includeDirs: [firmware.includeDir],
        output: join(scratch, `libtrap.${process.platform === 'darwin' ? 'dylib' : 'so'}`),
      },
      join(scratch, 'obj'),
    )
    const doomed = await FirmwareWorker.start({ firmware, pkg: { library } })
    const error = await doomed
      .request(Uint8Array.of(COMM_CUSTOM_APP_DATA, 1))
      .catch((e: unknown) => e)
    expect(error).toBeInstanceOf(FirmwareCrashedError)
    expect((error as FirmwareCrashedError).exit).toMatchObject({
      signal: 'SIGABRT',
      reason: 'crashed',
    })
    expect((error as FirmwareCrashedError).stderr).toContain('unimplemented VESC_IF->uart_start')
    expect(doomed.alive).toBe(false)
    await expect(doomed.request(Uint8Array.of(COMM_FW_VERSION))).rejects.toBeInstanceOf(
      FirmwareCrashedError,
    )

    const survivor = await FirmwareWorker.start(built)
    try {
      expect(await only(survivor, Uint8Array.of(COMM_FW_VERSION))).toHaveLength(31)
    } finally {
      await survivor.stop()
    }
  })

  test('a worker that misses its request deadline is killed', async () => {
    const stuck = await FirmwareWorker.start({ ...built, requestTimeoutMs: 50 })
    const error = await stuck.step(4_000_000_000).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(FirmwareCrashedError)
    expect((error as FirmwareCrashedError).exit).toMatchObject({
      signal: 'SIGKILL',
      reason: 'timeout',
    })
    expect(stuck.alive).toBe(false)
  })
})
