import { describe, expect, test } from 'bun:test'

import {
  MAX_ATTACHMENT_BYTES,
  type ProblemReportRequest,
} from '@/screens/report-problem/problemReportProtocol'
import {
  ProblemReportSendError,
  sendProblemReport,
  type FileUpload,
  type PreparedAttachment,
  type SendDeps,
  type SendProgress,
} from '@/screens/report-problem/sendProblemReport'

const request: ProblemReportRequest = {
  source: 'app',
  category: 'connection',
  message: 'Drops out',
  contact: null,
  appVersion: '1.0.0',
  platform: 'android',
  deviceSummary: {},
  bundle: {},
  attachments: [],
}

const file = (key: string, bytes: number): PreparedAttachment => ({
  key,
  kind: 'attachment',
  label: key,
  uri: `file:///${key}`,
  filename: `${key}.bin`,
  contentType: 'application/octet-stream',
  bytes,
})

interface Call {
  url: string
  init: RequestInit
}

function harness({
  createStatus = 201,
  finalizeStatus = 200,
  uploadStatus = 200,
  token = 'tok' as string | null,
  files = [] as PreparedAttachment[],
  createBody = null as string | null,
} = {}) {
  const calls: Call[] = []
  const uploads: FileUpload[] = []
  const deps: SendDeps = {
    serverUrl: 'https://api.test',
    authToken: async () => token,
    fetch: async (url, init) => {
      calls.push({ url, init })
      if (url.endsWith('/finalize')) {
        return new Response(JSON.stringify({ id: 'r1', code: 'RPT-ABCD' }), {
          status: finalizeStatus,
        })
      }
      if (createBody != null) return new Response(createBody, { status: createStatus })
      if (createStatus !== 201) {
        return new Response(JSON.stringify({ error: 'rate-limited' }), { status: createStatus })
      }
      return new Response(
        JSON.stringify({
          id: 'r1',
          code: 'RPT-ABCD',
          finalizeToken: 'fin',
          uploads: files.map((entry, index) => ({
            attachmentId: `a${index}`,
            method: 'PUT',
            url: `https://upload.test/${entry.key}`,
            headers: { 'content-length': String(entry.bytes) },
            expiresInSeconds: 900,
          })),
        }),
        { status: 201 },
      )
    },
    uploadFile: async (upload) => {
      uploads.push(upload)
      upload.onProgress(Number(upload.headers['content-length']))
      return { status: uploadStatus }
    },
  }
  const progress: SendProgress[] = []
  const run = (signal = new AbortController().signal) =>
    sendProblemReport({
      request,
      requestBytes: 100,
      files,
      deps,
      signal,
      onProgress: (value) => progress.push(value),
    })
  return { calls, uploads, progress, run }
}

const body = (call: Call | undefined) =>
  JSON.parse(String(call?.init.body)) as Record<string, unknown>
const headers = (call: Call | undefined) => call?.init.headers as Record<string, string>

describe('sendProblemReport', () => {
  test('sends the manifest, uploads in grant order, and finalizes with attachment ids', async () => {
    const files = [file('one', 10), file('two', 20)]
    const { calls, uploads, progress, run } = harness({ files })

    const result = await run()

    expect(result).toEqual({ id: 'r1', code: 'RPT-ABCD' })
    expect(calls[0]?.url).toBe('https://api.test/api/problem-reports')
    expect(headers(calls[0]).authorization).toBe('Bearer tok')
    expect(body(calls[0]).attachments).toEqual([
      {
        kind: 'attachment',
        filename: 'one.bin',
        contentType: 'application/octet-stream',
        bytes: 10,
      },
      {
        kind: 'attachment',
        filename: 'two.bin',
        contentType: 'application/octet-stream',
        bytes: 20,
      },
    ])
    expect(uploads.map((upload) => upload.url)).toEqual([
      'https://upload.test/one',
      'https://upload.test/two',
    ])
    expect(uploads[0]?.headers).toEqual({ 'content-length': '10' })
    expect(calls[1]?.url).toBe('https://api.test/api/problem-reports/r1/finalize')
    expect(headers(calls[1]).authorization).toBeUndefined()
    expect(body(calls[1])).toEqual({ finalizeToken: 'fin', uploadedAttachmentIds: ['a0', 'a1'] })
    const last = progress.at(-1)
    expect(last?.sentBytes).toBe(130)
    expect(last?.items.every((item) => item.state === 'sent')).toBe(true)
  })

  test('uses the creation receipt for an anonymous report with no attachments', async () => {
    const { calls, run } = harness({ token: null })

    const result = await run()

    expect(result).toEqual({ id: 'r1', code: 'RPT-ABCD' })
    expect(calls.map((call) => call.url)).toEqual(['https://api.test/api/problem-reports'])
    expect(headers(calls[0]).authorization).toBeUndefined()
  })

  test('maps server statuses to failures', async () => {
    const cases: [number, string][] = [
      [429, 'rate-limited'],
      [413, 'too-large'],
      [400, 'rejected'],
      [503, 'server'],
    ]
    for (const [status, failure] of cases) {
      const error = await harness({ createStatus: status })
        .run()
        .catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(ProblemReportSendError)
      expect((error as ProblemReportSendError).failure).toBe(failure as never)
      expect((error as ProblemReportSendError).status).toBe(status)
    }
  })

  test('treats a malformed success body as a server failure', async () => {
    for (const createBody of ['<html>', JSON.stringify({ id: 'r1', code: 'RPT-ABCD' })]) {
      const error = await harness({ createBody })
        .run()
        .catch((caught: unknown) => caught)
      expect((error as ProblemReportSendError).failure).toBe('server')
      expect((error as ProblemReportSendError).status).toBe(201)
    }
  })

  test('rejects empty or oversized files before contacting the server', async () => {
    const cases: [number, string][] = [
      [0, 'preparation'],
      [MAX_ATTACHMENT_BYTES + 1, 'too-large'],
    ]
    for (const [bytes, failure] of cases) {
      const { calls, run } = harness({ files: [file('one', bytes)] })
      const error = await run().catch((caught: unknown) => caught)
      expect((error as ProblemReportSendError).failure).toBe(failure as never)
      expect(calls).toHaveLength(0)
    }
  })

  test('stops on a failed upload without finalizing', async () => {
    const { calls, progress, run } = harness({ files: [file('one', 10)], uploadStatus: 403 })

    const error = await run().catch((caught: unknown) => caught)

    expect((error as ProblemReportSendError).failure).toBe('upload')
    expect(calls.some((call) => call.url.endsWith('/finalize'))).toBe(false)
    expect(progress.at(-1)?.items[1]?.state).toBe('failed')
  })

  test('reports cancellation when the signal aborts during an upload', async () => {
    const controller = new AbortController()
    const files = [file('one', 10)]
    const cancelled = sendProblemReport({
      request,
      requestBytes: 1,
      files,
      deps: {
        serverUrl: 'https://api.test',
        authToken: async () => null,
        fetch: async () =>
          new Response(
            JSON.stringify({
              id: 'r1',
              code: 'RPT-ABCD',
              finalizeToken: 'fin',
              uploads: [
                {
                  attachmentId: 'a0',
                  method: 'PUT',
                  url: 'https://upload.test/one',
                  headers: { 'content-length': '10' },
                  expiresInSeconds: 900,
                },
              ],
            }),
            { status: 201 },
          ),
        uploadFile: async () => {
          controller.abort()
          throw new Error('aborted')
        },
      },
      signal: controller.signal,
      onProgress: () => undefined,
    })

    const error = await cancelled.catch((caught: unknown) => caught)
    expect((error as ProblemReportSendError).failure).toBe('cancelled')
  })
})
