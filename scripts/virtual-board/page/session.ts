import { useCallback, useEffect, useRef, useState } from 'react'

import type { BatterySpec, BatteryState, HubBattery } from '../battery.ts'
import type { CommandResult } from '../commands.ts'
import type { AndroidPhone, Control, VirtualBoardState } from '../control.ts'
import type { FirmwareCatalog } from '../emulated.ts'
import type { BoardSpec, HubBoard, HubMessage } from '../hub.ts'
import type { RideInput } from '../ride.ts'

export type Send = (control: Control) => void

const DEADZONE = 0.12
const INPUT_SEND_MS = 40
const RIDE_KEYS = new Set([
  'KeyW',
  'KeyS',
  'KeyA',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'KeyQ',
  'KeyE',
  'Space',
  'KeyL',
  'KeyR',
])

export type RideControls = {
  gamepad: string | null
  hold: (code: string, down: boolean) => void
  toggleMount: () => void
  reset: () => void
}

const RELEASE_INPUT: Control = { type: 'input', input: { throttle: 0, carve: 0 } }

export function isTyping(target: EventTarget | null): boolean {
  if (target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) return true
  return target instanceof HTMLInputElement && target.type !== 'range' && target.type !== 'checkbox'
}

function useSocket(
  path: string | null,
  onMessage: (data: string) => void,
  farewell?: string,
): {
  online: boolean
  socket: { current: WebSocket | null }
} {
  const [online, setOnline] = useState(false)
  const socket = useRef<WebSocket | null>(null)
  const handler = useRef(onMessage)
  handler.current = onMessage

  useEffect(() => {
    if (path == null) return
    let closed = false
    let retry: ReturnType<typeof setTimeout> | undefined
    const open = () => {
      const ws = new WebSocket(
        `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`,
      )
      socket.current = ws
      ws.onopen = () => setOnline(true)
      ws.onmessage = (event) => handler.current(event.data as string)
      ws.onclose = () => {
        setOnline(false)
        if (!closed) retry = setTimeout(open, 1000)
      }
    }
    open()
    return () => {
      closed = true
      clearTimeout(retry)
      if (farewell && socket.current?.readyState === WebSocket.OPEN) socket.current.send(farewell)
      socket.current?.close()
      socket.current = null
    }
  }, [path, farewell])

  return { online, socket }
}

export function useHub(): {
  boards: HubBoard[] | null
  batteries: HubBattery[]
  online: boolean
} {
  const [boards, setBoards] = useState<HubBoard[] | null>(null)
  const [batteries, setBatteries] = useState<HubBattery[]>([])
  const { online } = useSocket('/hub', (data) => {
    const message = JSON.parse(data) as HubMessage
    if (message.type === 'boards') setBoards(message.boards)
    if (message.type === 'batteries') setBatteries(message.batteries)
  })
  return { boards, batteries, online }
}

export function useServer(boardId: string | null): {
  state: VirtualBoardState | null
  online: boolean
  send: Send
} {
  const [state, setState] = useState<VirtualBoardState | null>(null)
  const { online, socket } = useSocket(
    boardId ? `/ui?id=${encodeURIComponent(boardId)}` : null,
    (data) => setState(JSON.parse(data) as VirtualBoardState),
    JSON.stringify(RELEASE_INPUT),
  )

  useEffect(() => setState(null), [boardId])

  const send = useCallback<Send>(
    (control) => {
      if (socket.current?.readyState === WebSocket.OPEN)
        socket.current.send(JSON.stringify(control))
    },
    [socket],
  )

  return { state, online, send }
}

function axis(value: number | undefined): number {
  if (value == null || Math.abs(value) < DEADZONE) return 0
  return Math.sign(value) * ((Math.abs(value) - DEADZONE) / (1 - DEADZONE))
}

export function useRideInput(send: Send, state: VirtualBoardState | null): RideControls {
  const [gamepad, setGamepad] = useState<string | null>(null)
  const keys = useRef(new Set<string>())
  const mounted = useRef(false)
  const lifted = useRef({ left: false, right: false })
  const pressed = useRef<boolean[]>([])
  const last = useRef<{ input: RideInput; atMs: number } | null>(null)
  const latest = useRef(state)
  latest.current = state

  const boardId = state?.board.id
  useEffect(() => {
    keys.current.clear()
    pressed.current = []
    last.current = null
  }, [boardId])

  const leftPad = state?.input.leftPad
  const rightPad = state?.input.rightPad
  useEffect(() => {
    if (leftPad === rightPad) mounted.current = Boolean(leftPad)
  }, [leftPad, rightPad])

  const toggleMount = useCallback(() => {
    const input = latest.current?.input
    mounted.current = !(input ? input.leftPad || input.rightPad : mounted.current)
    const pads = { leftPad: mounted.current, rightPad: mounted.current }
    if (last.current) last.current.input = { ...last.current.input, ...pads }
    send({ type: 'input', input: pads })
  }, [send])

  const reset = useCallback(() => {
    mounted.current = false
    keys.current.clear()
    send({ type: 'scenario', name: 'reset' })
  }, [send])

  const hold = useCallback((code: string, down: boolean) => {
    if (down) keys.current.add(code)
    else keys.current.delete(code)
  }, [])

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (isTyping(event.target) || !RIDE_KEYS.has(event.code)) return
      event.preventDefault()
      keys.current.add(event.code)
      if (event.repeat) return
      if (event.code === 'Space') toggleMount()
      if (event.code === 'KeyL') send({ type: 'drop-link' })
      if (event.code === 'KeyR') reset()
    }
    const up = (event: KeyboardEvent) => {
      keys.current.delete(event.code)
      if (!isTyping(event.target) && RIDE_KEYS.has(event.code)) event.preventDefault()
    }
    const release = () => keys.current.clear()
    addEventListener('keydown', down)
    addEventListener('keyup', up)
    addEventListener('blur', release)
    return () => {
      removeEventListener('keydown', down)
      removeEventListener('keyup', up)
      removeEventListener('blur', release)
    }
  }, [send, toggleMount, reset])

  useEffect(() => {
    let frame = 0
    const loop = () => {
      frame = requestAnimationFrame(loop)
      const pad = navigator.getGamepads().find((candidate) => candidate != null) ?? null
      setGamepad((current) => (current === (pad?.id ?? null) ? current : (pad?.id ?? null)))
      let throttle = 0
      let carve = 0
      const k = keys.current
      if (k.has('KeyW') || k.has('ArrowUp')) throttle += 1
      if (k.has('KeyS') || k.has('ArrowDown')) throttle -= 1
      if (k.has('KeyA') || k.has('ArrowLeft')) carve -= 1
      if (k.has('KeyD') || k.has('ArrowRight')) carve += 1
      lifted.current = { left: k.has('KeyQ'), right: k.has('KeyE') }
      if (pad) {
        const button = (index: number) => pad.buttons[index]?.pressed ?? false
        const edge = (index: number) => {
          const now = button(index)
          const was = pressed.current[index] ?? false
          pressed.current[index] = now
          return now && !was
        }
        const triggers = (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0)
        throttle = throttle || (Math.abs(triggers) > 0.05 ? triggers : -axis(pad.axes[1]))
        carve = carve || axis(pad.axes[2]) || axis(pad.axes[0])
        lifted.current = {
          left: lifted.current.left || button(4),
          right: lifted.current.right || button(5),
        }
        if (edge(0)) toggleMount()
        if (edge(1)) send({ type: 'drop-link' })
        if (edge(3))
          send({
            type: 'faults',
            faults: { inRange: !(latest.current?.board.faults.inRange ?? true) },
          })
        if (edge(2)) reset()
      }
      const input: RideInput = {
        throttle: Math.round(throttle * 100) / 100,
        carve: Math.round(carve * 100) / 100,
        leftPad: mounted.current && !lifted.current.left,
        rightPad: mounted.current && !lifted.current.right,
      }
      const now = performance.now()
      if (!last.current) {
        last.current = { input, atMs: now }
        return
      }
      const previous = last.current.input
      const changed = (Object.keys(input) as Array<keyof RideInput>).filter(
        (key) => input[key] !== previous[key],
      )
      if (changed.length && now - last.current.atMs >= INPUT_SEND_MS) {
        last.current = { input, atMs: now }
        send({
          type: 'input',
          input: Object.fromEntries(changed.map((key) => [key, input[key]])),
        })
      }
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [send, toggleMount, reset])

  return { gamepad, hold, toggleMount, reset }
}

export async function listAndroidPhones(): Promise<AndroidPhone[]> {
  const response = await fetch('/api/android-phones')
  if (!response.ok) throw new Error(`phone list answered ${response.status}`)
  return (await response.json()) as AndroidPhone[]
}

export async function launchApp(target: 'android' | 'ios', serial?: string): Promise<string> {
  const query = serial ? `?serial=${encodeURIComponent(serial)}` : ''
  const response = await fetch(`/api/launch/${target}${query}`, { method: 'POST' })
  const body = (await response.json().catch(() => ({}))) as { launched?: string[]; error?: string }
  if (!response.ok) throw new Error(body.error ?? `launch answered ${response.status}`)
  return `opened on ${body.launched?.join(', ')}`
}

export async function copyAppLink(state: VirtualBoardState): Promise<string> {
  const link = state.links.lan ?? state.links.local
  await navigator.clipboard.writeText(link)
  return `copied ${link}`
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, init)
  if (response.status === 204) return undefined as T
  const body = (await response.json().catch(() => ({}))) as T & { error?: string }
  if (!response.ok) throw new Error(body.error ?? `${path} answered ${response.status}`)
  return body
}

export type FirmwareList = FirmwareCatalog & { recordings: string[] }

export const listFirmware = () => api<FirmwareList>('/api/firmware')

export const createBoard = (spec: BoardSpec) => post<HubBoard>('/api/boards', spec)

export const removeBoard = (id: string) =>
  api<void>(`/api/boards/${encodeURIComponent(id)}`, { method: 'DELETE' })

export const powerBoard = (id: string, on: boolean) =>
  post<HubBoard>(`/api/boards/${encodeURIComponent(id)}/power`, { on })

const batteryPath = (id: string, path = '') => `/api/batteries/${encodeURIComponent(id)}${path}`

const post = <T>(path: string, body: unknown) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body) })

export const createBattery = (spec: BatterySpec) => post<HubBattery>('/api/batteries', spec)

export const removeBattery = (id: string) => api<void>(batteryPath(id), { method: 'DELETE' })

export const powerBattery = (id: string, on: boolean) =>
  post<HubBattery>(batteryPath(id, '/power'), { on })

export const fetchBattery = (id: string) => api<BatteryState>(batteryPath(id, '/state'))

export const commandBattery = (id: string, line: string) =>
  post<{ results: CommandResult[]; state: BatteryState }>(batteryPath(id, '/command'), { line })
