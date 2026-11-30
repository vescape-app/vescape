import { dlopen, FFIType } from 'bun:ffi'

import { FIRMWARE_INPUTS, type FirmwareInput } from './inputs.ts'
import type { ConfigWrite, WorkerConfig, WorkerMessage, WorkerRequest } from './worker.ts'

const REPLY_CAPACITY = 4096
const CONFIG_WRITES: readonly ConfigWrite[] = ['rejected', 'accepted', 'truncated']

const config = JSON.parse(process.argv[2]) as WorkerConfig
function send(message: WorkerMessage): void {
  process.send?.(message)
}

const { symbols: fw } = dlopen(config.firmwareLibrary, {
  vfw_init: { args: [], returns: FFIType.i32 },
  vfw_load_package: {
    args: [FFIType.cstring, FFIType.i32, FFIType.i32, FFIType.i32],
    returns: FFIType.i32,
  },
  vfw_set: { args: [FFIType.i32, FFIType.f64], returns: FFIType.void },
  vfw_step_us: { args: [FFIType.u32], returns: FFIType.void },
  vfw_process: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
  vfw_pop_reply: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
  vfw_get_motor_current_request: { args: [], returns: FFIType.f64 },
  vfw_stop_package: { args: [], returns: FFIType.void },
  vfw_take_config_write: { args: [], returns: FFIType.i32 },
})

const inputIndex = new Map<string, number>(FIRMWARE_INPUTS.map((input, index) => [input, index]))
const replyBuffer = new Uint8Array(REPLY_CAPACITY)

function drain(): Uint8Array[] {
  const replies: Uint8Array[] = []
  for (;;) {
    const length = fw.vfw_pop_reply(replyBuffer, replyBuffer.length)
    if (length < 0) return replies
    replies.push(replyBuffer.slice(0, length))
  }
}

function handle(request: WorkerRequest): void {
  switch (request.op) {
    case 'set':
      for (const [input, value] of Object.entries(request.inputs)) {
        const index = inputIndex.get(input as FirmwareInput)
        if (index != null && value != null) fw.vfw_set(index, value)
      }
      return send({ type: 'result', id: request.id })
    case 'step':
      fw.vfw_step_us(request.dtUs)
      return send({ type: 'result', id: request.id, replies: drain() })
    case 'request':
      if (request.payload.length > 0) fw.vfw_process(request.payload, request.payload.length)
      return send({
        type: 'result',
        id: request.id,
        replies: drain(),
        configWrite: CONFIG_WRITES[fw.vfw_take_config_write()] ?? null,
      })
    case 'motorCurrent':
      return send({ type: 'result', id: request.id, value: fw.vfw_get_motor_current_request() })
    case 'stop':
      fw.vfw_stop_package()
      send({ type: 'result', id: request.id })
      process.exit(0)
  }
}

const slots = fw.vfw_init()
const threads = fw.vfw_load_package(
  Buffer.from(`${config.packageLibrary}\0`),
  config.major,
  config.minor,
  config.testVersion,
)
if (threads < 0) {
  send({ type: 'failed', reason: `vfw_load_package(${config.packageLibrary}) returned ${threads}` })
  process.exit(1)
}
process.on('message', (message) => handle(message as WorkerRequest))
send({ type: 'ready', slots, threads })
