import {
  finalizeProblemReportUrl,
  MAX_ATTACHMENT_BYTES,
  problemReportsUrl,
  type AttachmentKind,
  type AttachmentManifest,
  type FinalizeRequest,
  type FinalizedProblemReport,
  type ProblemReportReceipt,
  type ProblemReportRequest,
  type ProblemReportServerError,
} from '@/screens/report-problem/problemReportProtocol'

export interface PreparedAttachment {
  key: string
  kind: AttachmentKind
  label: string
  uri: string
  filename: string
  contentType: string | null
  bytes: number
}

export type UploadItemState = 'pending' | 'sending' | 'sent' | 'failed'

export interface UploadItemProgress {
  key: string
  label: string
  bytes: number
  sentBytes: number
  state: UploadItemState
}

export interface SendProgress {
  sentBytes: number
  totalBytes: number
  items: UploadItemProgress[]
}

export interface FileUpload {
  uri: string
  url: string
  headers: Record<string, string>
  signal: AbortSignal
  onProgress: (sentBytes: number) => void
}

export interface SendDeps {
  serverUrl: string
  fetch: (url: string, init: RequestInit) => Promise<Response>
  uploadFile: (upload: FileUpload) => Promise<{ status: number }>
  authToken: () => Promise<string | null>
}

export type SendFailure =
  | 'preparation'
  | 'network'
  | 'rate-limited'
  | 'too-large'
  | 'rejected'
  | 'server'
  | 'upload'
  | 'cancelled'

export class ProblemReportSendError extends Error {
  constructor(
    readonly failure: SendFailure,
    readonly status: number | null = null,
    readonly serverError: ProblemReportServerError | null = null,
  ) {
    super(`Problem report failed: ${failure}${status ? ` (${status})` : ''}`)
  }
}

export const REPORT_DATA_KEY = 'report'

export function manifestFor(files: readonly PreparedAttachment[]): AttachmentManifest[] {
  return files.map(({ kind, filename, contentType, bytes }) => ({
    kind,
    filename,
    contentType,
    bytes,
  }))
}

export async function sendProblemReport({
  request,
  requestBytes,
  files,
  deps,
  signal,
  onProgress,
}: {
  request: ProblemReportRequest
  requestBytes: number
  files: readonly PreparedAttachment[]
  deps: SendDeps
  signal: AbortSignal
  onProgress: (progress: SendProgress) => void
}): Promise<FinalizedProblemReport> {
  for (const file of files) {
    if (file.bytes > MAX_ATTACHMENT_BYTES) throw new ProblemReportSendError('too-large')
    if (!(file.bytes > 0)) throw new ProblemReportSendError('preparation')
  }
  const items: UploadItemProgress[] = [
    {
      key: REPORT_DATA_KEY,
      label: 'Report and app data',
      bytes: requestBytes,
      sentBytes: 0,
      state: 'sending',
    },
    ...files.map((file) => ({
      key: file.key,
      label: file.label,
      bytes: file.bytes,
      sentBytes: 0,
      state: 'pending' as const,
    })),
  ]
  const totalBytes = items.reduce((sum, item) => sum + item.bytes, 0)
  const publish = () =>
    onProgress({
      sentBytes: items.reduce((sum, item) => sum + item.sentBytes, 0),
      totalBytes,
      items: items.map((item) => ({ ...item })),
    })
  const update = (index: number, patch: Partial<UploadItemProgress>) => {
    items[index] = { ...items[index]!, ...patch }
    publish()
  }
  publish()

  let token: string | null
  try {
    token = await deps.authToken()
  } catch {
    throw new ProblemReportSendError(signal.aborted ? 'cancelled' : 'network')
  }
  const receipt = await postJson(
    deps,
    problemReportsUrl(deps.serverUrl),
    { ...request, attachments: manifestFor(files) },
    token,
    signal,
    201,
    isReceipt,
  )
  update(0, { sentBytes: requestBytes, state: 'sent' })

  if (receipt.uploads.length !== files.length) throw new ProblemReportSendError('server')

  for (const [index, grant] of receipt.uploads.entries()) {
    const file = files[index]!
    const itemIndex = index + 1
    update(itemIndex, { state: 'sending' })
    let status: number
    try {
      ;({ status } = await deps.uploadFile({
        uri: file.uri,
        url: grant.url,
        headers: grant.headers,
        signal,
        onProgress: (sentBytes) =>
          update(itemIndex, { sentBytes: Math.min(sentBytes, file.bytes) }),
      }))
    } catch (error) {
      update(itemIndex, { state: 'failed' })
      throw signal.aborted ? new ProblemReportSendError('cancelled') : asNetworkError(error)
    }
    if (status < 200 || status >= 300) {
      update(itemIndex, { state: 'failed' })
      throw new ProblemReportSendError('upload', status)
    }
    update(itemIndex, { sentBytes: file.bytes, state: 'sent' })
  }

  const finalize: FinalizeRequest =
    receipt.uploads.length > 0
      ? {
          finalizeToken: receipt.finalizeToken,
          uploadedAttachmentIds: receipt.uploads.map((grant) => grant.attachmentId),
        }
      : { finalizeToken: receipt.finalizeToken }
  return postJson(
    deps,
    finalizeProblemReportUrl(deps.serverUrl, receipt.id),
    finalize,
    null,
    signal,
    200,
    isFinalized,
  )
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const hasIdAndCode = (value: unknown): value is Record<string, unknown> =>
  isRecord(value) && typeof value.id === 'string' && typeof value.code === 'string'

const isFinalized = (value: unknown): value is FinalizedProblemReport => hasIdAndCode(value)

const isReceipt = (value: unknown): value is ProblemReportReceipt =>
  hasIdAndCode(value) && typeof value.finalizeToken === 'string' && Array.isArray(value.uploads)

function asNetworkError(error: unknown): ProblemReportSendError {
  return error instanceof ProblemReportSendError ? error : new ProblemReportSendError('network')
}

async function postJson<T>(
  deps: SendDeps,
  url: string,
  body: unknown,
  token: string | null,
  signal: AbortSignal,
  expectedStatus: number,
  isValid: (value: unknown) => value is T,
): Promise<T> {
  let response: Response
  try {
    response = await deps.fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal,
    })
  } catch {
    throw new ProblemReportSendError(signal.aborted ? 'cancelled' : 'network')
  }
  if (response.status !== expectedStatus) {
    const serverError = await readServerError(response)
    throw new ProblemReportSendError(failureFor(response.status), response.status, serverError)
  }
  let parsed: unknown
  try {
    parsed = await response.json()
  } catch {
    throw new ProblemReportSendError(signal.aborted ? 'cancelled' : 'server', response.status)
  }
  if (!isValid(parsed)) throw new ProblemReportSendError('server', response.status)
  return parsed
}

async function readServerError(response: Response): Promise<ProblemReportServerError | null> {
  try {
    const body = (await response.json()) as { error?: unknown }
    return typeof body.error === 'string' ? (body.error as ProblemReportServerError) : null
  } catch {
    return null
  }
}

function failureFor(status: number): SendFailure {
  if (status === 429) return 'rate-limited'
  if (status === 413) return 'too-large'
  if (status >= 400 && status < 500) return 'rejected'
  return 'server'
}
