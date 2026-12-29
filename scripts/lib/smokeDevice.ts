import { applicationId } from '../../src/config/appVariant.ts'
import { listAdbDevices } from './devices.ts'

const COMPANION_UNBIND_TIMEOUT_MS = 15_000

export interface SmokeDevice {
  metroName(): Promise<string>
  exposePort(port: number): Promise<void>
  unexposePort(port: number): Promise<void>
  kill(): Promise<void>
  launch(): Promise<void>
  manualDisconnectBoardId(): Promise<string | null>
}

async function run(command: string[]): Promise<string> {
  const proc = Bun.spawn(command, { stdout: 'pipe', stderr: 'pipe' })
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0) {
    throw new Error(`${command.join(' ')} failed (${code}): ${stderr.trim() || stdout.trim()}`)
  }
  return stdout
}

function devClientUrl(metroPort: number): string {
  return `exp+vescape://expo-development-client/?url=${encodeURIComponent(`http://127.0.0.1:${metroPort}`)}`
}

export function companionAssociationId(list: string, address: string): string | null {
  const wanted = address.toLowerCase()
  for (const line of list.toLowerCase().split('\n')) {
    const at = line.indexOf(wanted)
    if (at < 0) continue
    const id = line.match(/mid=(\d+)/) ?? line.slice(at + wanted.length).match(/^\s+(\d+)\b/)
    if (id) return id[1]!
  }
  return null
}

export class AndroidSmokeDevice implements SmokeDevice {
  private constructor(
    private readonly serial: string,
    private readonly metroPort: number,
  ) {}

  static resolve(requested: string | null, metroPort: number): AndroidSmokeDevice {
    const phones = listAdbDevices().filter((device) => !device.isWatch)
    if (phones.length === 0) throw new Error('No Android phone or emulator connected')
    if (!requested) return new AndroidSmokeDevice(phones[0].serial, metroPort)
    const match = phones.find((device) =>
      [device.serial, device.name, device.expoName, device.hardware].includes(requested),
    )
    if (!match) throw new Error(`Android device "${requested}" not found`)
    return new AndroidSmokeDevice(match.serial, metroPort)
  }

  async metroName(): Promise<string> {
    return (await this.shell('getprop', 'ro.product.model')).trim()
  }

  adb(args: string[]): Promise<string> {
    return run(['adb', '-s', this.serial, ...args])
  }

  shell(...args: string[]): Promise<string> {
    return this.adb(['shell', ...args])
  }

  async exposePort(port: number): Promise<void> {
    await this.adb(['reverse', `tcp:${port}`, `tcp:${port}`])
  }

  async unexposePort(port: number): Promise<void> {
    await this.adb(['reverse', '--remove', `tcp:${port}`])
  }

  async kill(): Promise<void> {
    await this.shell('am', 'force-stop', applicationId)
  }

  async launch(): Promise<void> {
    await this.shell(
      `am start -W -a android.intent.action.VIEW -d '${devClientUrl(this.metroPort)}' ${applicationId}`,
    )
  }

  async manualDisconnectBoardId(): Promise<string | null> {
    const xml = await this.shell(
      `run-as ${applicationId} cat shared_prefs/vesc_manual_disconnect_auto_start_gate.xml || true`,
    )
    return xml.match(/name="board_id">([^<]+)</)?.[1] ?? null
  }

  async isRunning(): Promise<boolean> {
    return (await this.shell(`pidof ${applicationId} || true`)).trim() !== ''
  }

  async hide(): Promise<void> {
    await this.shell('input', 'keyevent', 'KEYCODE_HOME')
  }

  async reopen(): Promise<void> {
    await this.shell('am', 'start', '-W', '-n', `${applicationId}/.MainActivity`)
  }

  async killInBackground(): Promise<void> {
    await this.hide()
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await this.shell('am', 'kill', applicationId)
      await Bun.sleep(500)
      if (!(await this.isRunning())) return
    }
    throw new Error('The app kept running in the background')
  }

  async removeFromRecents(): Promise<void> {
    const tasks = await this.shell('am', 'stack', 'list')
    const taskId = tasks.match(new RegExp(`taskId=(\\d+): ${applicationId}/`))?.[1]
    if (!taskId) throw new Error('The app has no task in recents')
    await this.shell('am', 'stack', 'remove', taskId)
  }

  async tapNotificationAction(label: string): Promise<void> {
    await this.shell('cmd', 'statusbar', 'expand-notifications')
    try {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await Bun.sleep(500)
        const node = (await this.screenNodes()).find(
          ({ text }) => text.toLowerCase() === label.toLowerCase(),
        )
        if (!node) continue
        await this.shell('input', 'tap', String(node.x), String(node.y))
        await Bun.sleep(500)
        return
      }
      throw new Error(`The notification shade shows no "${label}" action`)
    } finally {
      await this.shell('cmd', 'statusbar', 'collapse')
    }
  }

  private async screenNodes(): Promise<{ text: string; x: number; y: number }[]> {
    const path = '/sdcard/smoke-core-window.xml'
    const xml = await this.shell(
      `uiautomator dump ${path} >/dev/null && cat ${path}; rm -f ${path}`,
    )
    return [...xml.matchAll(/ text="([^"]+)"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].map(
      ([, text, left, top, right, bottom]) => ({
        text: text!,
        x: Math.round((Number(left) + Number(right)) / 2),
        y: Math.round((Number(top) + Number(bottom)) / 2),
      }),
    )
  }

  get isEmulator(): boolean {
    return this.serial.startsWith('emulator-')
  }

  async setPosition(longitude: number, latitude: number): Promise<void> {
    await this.adb(['emu', 'geo', 'fix', String(longitude), String(latitude)])
  }

  async setLocationEnabled(enabled: boolean): Promise<void> {
    await this.shell('cmd', 'location', 'set-location-enabled', String(enabled))
  }

  async associateCompanion(address: string): Promise<string> {
    await this.shell(`cmd companiondevice associate 0 ${applicationId} ${address}`)
    const associations = await this.shell('cmd', 'companiondevice', 'list', '0')
    const id = companionAssociationId(associations, address)
    if (!id) throw new Error(`No companion association for ${address}: ${associations}`)
    return id
  }

  async disassociateCompanion(address: string): Promise<void> {
    await this.shell(`cmd companiondevice disassociate 0 ${applicationId} ${address}`)
  }

  async companionAppeared(associationId: string): Promise<void> {
    await this.shell('cmd', 'companiondevice', 'simulate-device-appeared', associationId)
  }

  async companionDisappeared(associationId: string): Promise<void> {
    await this.shell('cmd', 'companiondevice', 'simulate-device-disappeared', associationId)
    const deadline = Date.now() + COMPANION_UNBIND_TIMEOUT_MS
    while (await this.companionServiceRunning()) {
      if (Date.now() >= deadline) throw new Error('Android kept the companion service bound')
      await Bun.sleep(500)
    }
  }

  private async companionServiceRunning(): Promise<boolean> {
    const services = await this.shell('dumpsys', 'activity', 'services', applicationId)
    return /ServiceRecord\{[^}]*BoardCompanionDeviceService/.test(services)
  }
}

export class IosSmokeDevice implements SmokeDevice {
  private constructor(
    private readonly udid: string,
    private readonly name: string,
    private readonly metroPort: number,
  ) {}

  static async resolve(requested: string | null, metroPort: number): Promise<IosSmokeDevice> {
    const listed = JSON.parse(
      await run(['xcrun', 'simctl', 'list', 'devices', 'booted', '-j']),
    ) as { devices: Record<string, { udid: string; name: string }[]> }
    const phones = Object.entries(listed.devices)
      .filter(([runtime]) => runtime.includes('iOS'))
      .flatMap(([, devices]) => devices)
    const match = requested
      ? phones.find(({ udid, name }) => udid === requested || name === requested)
      : phones[0]
    if (!match) throw new Error(`No booted iOS Simulator${requested ? ` "${requested}"` : ''}`)
    return new IosSmokeDevice(match.udid, match.name, metroPort)
  }

  async metroName(): Promise<string> {
    return this.name
  }

  async exposePort(): Promise<void> {}

  async unexposePort(): Promise<void> {}

  async kill(): Promise<void> {
    await run(['xcrun', 'simctl', 'terminate', this.udid, applicationId])
  }

  async launch(): Promise<void> {
    await run(['xcrun', 'simctl', 'openurl', this.udid, devClientUrl(this.metroPort)])
  }

  private async preferencesDomain(): Promise<string> {
    const container = await run([
      'xcrun',
      'simctl',
      'get_app_container',
      this.udid,
      applicationId,
      'data',
    ])
    return `${container.trim()}/Library/Preferences/${applicationId}`
  }

  async writeSessionResumeMarker(appBoardId: string, bleId: string): Promise<void> {
    const domain = await this.preferencesDomain()
    await run([
      'xcrun',
      'simctl',
      'spawn',
      this.udid,
      'defaults',
      'write',
      domain,
      'vescape.session.resume',
      '-dict',
      'appBoardId',
      appBoardId,
      'bleId',
      bleId,
      'recordingActive',
      '-bool',
      'false',
    ])
  }

  async clearSessionResumeMarker(): Promise<void> {
    const domain = await this.preferencesDomain()
    const proc = Bun.spawn(
      [
        'xcrun',
        'simctl',
        'spawn',
        this.udid,
        'defaults',
        'delete',
        domain,
        'vescape.session.resume',
      ],
      { stdout: 'ignore', stderr: 'ignore' },
    )
    await proc.exited
  }

  async manualDisconnectBoardId(): Promise<string | null> {
    const domain = await this.preferencesDomain()
    const defaults = Bun.spawn(
      [
        'xcrun',
        'simctl',
        'spawn',
        this.udid,
        'defaults',
        'read',
        domain,
        'vesc_manual_disconnect_auto_start_board_id',
      ],
      { stdout: 'pipe', stderr: 'ignore' },
    )
    const value = (await new Response(defaults.stdout).text()).trim()
    return (await defaults.exited) === 0 && value ? value : null
  }
}
