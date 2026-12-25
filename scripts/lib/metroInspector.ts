interface DebuggerTarget {
  appId?: string
  deviceName?: string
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
    socket.addEventListener('close', () => {
      for (const settle of this.inflight.values()) settle({ error: 'Metro inspector disconnected' })
      this.inflight.clear()
    })
  }

  static async connect(
    port: number,
    appId: string,
    readinessExpression: string,
    timeoutMs = 120_000,
    deviceName: string | null = null,
  ): Promise<MetroInspector> {
    const deadlineAt = Date.now() + timeoutMs
    const remainingMs = () => Math.max(0, deadlineAt - Date.now())
    let lastProblem = 'no attempt made'
    while (remainingMs() > 0) {
      const targets = await MetroInspector.listTargets(
        port,
        appId,
        deviceName,
        AbortSignal.timeout(Math.min(5_000, remainingMs())),
      ).catch((error: unknown) => {
        lastProblem = String(error)
        return null
      })
      if (targets?.length === 0) lastProblem = `no ${appId} debugger target`
      for (const target of targets ?? []) {
        if (remainingMs() === 0) break
        let inspector: MetroInspector | undefined
        try {
          inspector = await MetroInspector.open(
            port,
            target.webSocketDebuggerUrl!,
            Math.min(5_000, remainingMs()),
          )
          const ready = await inspector.evaluateRaw(
            readinessExpression,
            Math.min(8_000, remainingMs()),
          )
          if (ready !== true) throw new Error('App readiness probe returned false')
          return inspector
        } catch (error) {
          lastProblem = `${target.title ?? 'target'}: ${String(error)}`
          inspector?.close()
        }
      }
      await Bun.sleep(Math.min(1_000, remainingMs()))
    }
    throw new Error(
      `App ${appId} did not become ready through the Metro inspector on port ${port} within ${timeoutMs} ms (${lastProblem}). Start Metro and open the dev app first.`,
    )
  }

  private static async listTargets(
    port: number,
    appId: string,
    deviceName: string | null,
    signal: AbortSignal,
  ): Promise<DebuggerTarget[]> {
    const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal })
    if (!response.ok) {
      throw new Error(`Metro /json/list returned ${response.status} on port ${port}`)
    }
    const targets = (await response.json()) as DebuggerTarget[]
    const matching = targets
      .filter(
        (item) =>
          item.appId === appId &&
          item.webSocketDebuggerUrl &&
          (!deviceName || item.deviceName?.split(' - ')[0] === deviceName),
      )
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

  private static async open(port: number, url: string, timeoutMs: number): Promise<MetroInspector> {
    const BunWebSocket = WebSocket as unknown as new (
      url: string,
      options: { headers: Record<string, string> },
    ) => WebSocket
    const socket = new BunWebSocket(url, {
      headers: { Origin: `http://127.0.0.1:${port}` },
    })

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Metro inspector connect timed out')),
        timeoutMs,
      )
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
    }).catch((error: unknown) => {
      socket.close()
      throw error
    })

    return new MetroInspector(socket)
  }

  async waitUntilResponsive(
    quietMs: number,
    maxProbeMs: number,
    timeoutMs: number,
  ): Promise<{ responsive: boolean; slowestProbeMs: number }> {
    const deadlineAt = Date.now() + timeoutMs
    let quietSinceAt = Date.now()
    let slowestProbeMs = 0
    while (Date.now() < deadlineAt) {
      const startedAt = Date.now()
      await this.evaluateRaw('true', deadlineAt - startedAt)
      const probeMs = Date.now() - startedAt
      slowestProbeMs = Math.max(slowestProbeMs, probeMs)
      if (probeMs > maxProbeMs) quietSinceAt = Date.now()
      if (Date.now() - quietSinceAt >= quietMs) return { responsive: true, slowestProbeMs }
      await Bun.sleep(100)
    }
    return { responsive: false, slowestProbeMs }
  }

  private async evaluateRaw(expression: string, timeoutMs: number): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN) throw new Error('Metro inspector disconnected')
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
      Bun.sleep(timeoutMs).then(() => {
        this.inflight.delete(requestId)
        throw new Error(`Runtime.evaluate timed out after ${timeoutMs} ms`)
      }),
    ])
    if (response.error || response.result?.exceptionDetails) {
      throw new Error(`CDP evaluation failed: ${JSON.stringify(response)}`)
    }
    return response.result?.result?.value
  }

  async eval<T>(body: string, timeoutMs = 35_000): Promise<T> {
    const tag = `__smokeCore_${crypto.randomUUID().replaceAll('-', '')}`
    const deadlineAt = Date.now() + timeoutMs
    const remainingMs = () => Math.max(1, deadlineAt - Date.now())
    await this.evaluateRaw(
      `globalThis.${tag}=null;(async()=>{${body}})().then(` +
        `value=>{globalThis.${tag}=JSON.stringify({ok:true,value});},` +
        `error=>{globalThis.${tag}=JSON.stringify({ok:false,message:error?.message??String(error),code:error?.code??null});}` +
        `);'scheduled'`,
      remainingMs(),
    )
    try {
      while (Date.now() < deadlineAt) {
        const raw = await this.evaluateRaw(`globalThis.${tag}`, remainingMs())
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
      await this.evaluateRaw(`delete globalThis.${tag}`, 8_000).catch((error: unknown) => {
        console.warn(`Failed to clean up ${tag}:`, error)
      })
    }
  }

  close(): void {
    this.socket.close()
  }
}
