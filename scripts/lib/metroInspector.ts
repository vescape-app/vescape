interface DebuggerTarget {
  appId?: string
  title?: string
  webSocketDebuggerUrl?: string
}

interface CdpResponse {
  id?: number
  error?: unknown
  result?: {
    exceptionDetails?: unknown
    result?: {
      value?: unknown
    }
  }
}

export class AppEvalError extends Error {
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message)
  }
}

export class MetroInspector {
  private nextId = 0
  private readonly inflight = new Map<number, (response: CdpResponse) => void>()

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', (event) => {
      const response = JSON.parse(String(event.data)) as CdpResponse
      if (response.id != null) {
        this.inflight.get(response.id)?.(response)
        this.inflight.delete(response.id)
      }
    })
  }

  static async connect(port: number, appId: string, timeoutMs = 120_000): Promise<MetroInspector> {
    const deadlineAt = Date.now() + timeoutMs
    let lastProblem = 'no attempt made'
    while (Date.now() < deadlineAt) {
      const targets = await MetroInspector.listTargets(port, appId).catch((error: unknown) => {
        lastProblem = String(error)
        return null
      })
      if (targets?.length === 0) lastProblem = `no ${appId} debugger target`
      for (const target of targets ?? []) {
        const inspector = await MetroInspector.open(port, target.webSocketDebuggerUrl!).catch(
          (error: unknown) => {
            lastProblem = String(error)
            return null
          },
        )
        if (!inspector) continue
        try {
          await inspector.evaluateRaw('1')
          return inspector
        } catch (error) {
          lastProblem = `${target.title ?? 'target'}: ${String(error)}`
          inspector.close()
        }
      }
      await Bun.sleep(1_000)
    }
    throw new Error(
      `No responsive ${appId} debugger target on Metro port ${port} within ${timeoutMs} ms (${lastProblem}). Start Metro and open the dev app first.`,
    )
  }

  private static async listTargets(port: number, appId: string): Promise<DebuggerTarget[]> {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`)
    if (!response.ok) {
      throw new Error(`Metro /json/list returned ${response.status} on port ${port}`)
    }
    const targets = (await response.json()) as DebuggerTarget[]
    const matching = targets
      .filter((item) => item.appId === appId && item.webSocketDebuggerUrl)
      .reverse()
    return [
      ...matching.filter(
        (item) => item.title !== 'React Native Experimental (Improved Chrome Reloads)',
      ),
      ...matching.filter(
        (item) => item.title === 'React Native Experimental (Improved Chrome Reloads)',
      ),
    ]
  }

  private static async open(port: number, url: string): Promise<MetroInspector> {
    const BunWebSocket = WebSocket as unknown as new (
      url: string,
      options: { headers: Record<string, string> },
    ) => WebSocket
    const socket = new BunWebSocket(url, {
      headers: { Origin: `http://127.0.0.1:${port}` },
    })

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Metro inspector connect timed out')), 5_000)
      timer.unref()
      socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer)
          resolve()
        },
        { once: true },
      )
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer)
          reject(new Error('Metro inspector WebSocket error'))
        },
        { once: true },
      )
    })

    return new MetroInspector(socket)
  }

  private async evaluateRaw(expression: string): Promise<unknown> {
    const requestId = ++this.nextId
    const response = await Promise.race([
      new Promise<CdpResponse>((resolve) => {
        this.inflight.set(requestId, resolve)
        this.socket.send(
          JSON.stringify({
            id: requestId,
            method: 'Runtime.evaluate',
            params: { expression, returnByValue: true },
          }),
        )
      }),
      Bun.sleep(8_000).then(() => {
        this.inflight.delete(requestId)
        throw new Error('Runtime.evaluate timed out')
      }),
    ])
    if (response.error || response.result?.exceptionDetails) {
      throw new Error(`CDP evaluation failed: ${JSON.stringify(response)}`)
    }
    return response.result?.result?.value
  }

  async eval<T>(body: string, timeoutMs = 35_000): Promise<T> {
    const tag = `__smokeCore_${crypto.randomUUID().replaceAll('-', '')}`
    await this.evaluateRaw(
      `globalThis.${tag}=null;(async()=>{${body}})().then(` +
        `value=>{globalThis.${tag}=JSON.stringify({ok:true,value});},` +
        `error=>{globalThis.${tag}=JSON.stringify({ok:false,message:error?.message??String(error),code:error?.code??null});}` +
        `);'scheduled'`,
    )
    const deadlineAt = Date.now() + timeoutMs
    try {
      while (Date.now() < deadlineAt) {
        const raw = await this.evaluateRaw(`globalThis.${tag}`)
        if (typeof raw === 'string') {
          const parsed = JSON.parse(raw) as
            { ok: true; value: T } | { ok: false; message: string; code: string | null }
          if (!parsed.ok) throw new AppEvalError(parsed.message, parsed.code)
          return parsed.value
        }
        await Bun.sleep(100)
      }
      throw new Error(`App eval timed out after ${timeoutMs} ms`)
    } finally {
      await this.evaluateRaw(`delete globalThis.${tag}`).catch((error) => {
        console.warn(`Failed to clean up ${tag}:`, error)
      })
    }
  }

  close(): void {
    this.socket.close()
  }
}
