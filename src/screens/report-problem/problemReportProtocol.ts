export const MAX_REPORT_REQUEST_BYTES = 5 * 1024 * 1024
export const MAX_DEVICE_SUMMARY_BYTES = 8 * 1024
export const MAX_ATTACHMENTS = 10
export const MAX_ATTACHMENT_BYTES = 1024 * 1024 * 1024
export const MAX_MESSAGE_LENGTH = 20_000
export const MAX_CONTACT_LENGTH = 320
export const MAX_FILENAME_LENGTH = 255

export const PROBLEM_REPORT_CATEGORIES = [
  'connection',
  'ride_history',
  'tune_refloat',
  'watch',
  'performance',
  'app_crash',
  'other',
] as const

export type ProblemReportCategory = (typeof PROBLEM_REPORT_CATEGORIES)[number]

export type AttachmentKind = 'attachment' | 'debug_recording' | 'ride_export'

export interface AttachmentManifest {
  kind: AttachmentKind
  filename: string
  contentType: string | null
  bytes: number
}

export interface ProblemReportRequest {
  source: 'app'
  category: ProblemReportCategory
  message: string
  contact: string | null
  appVersion: string | null
  platform: string | null
  deviceSummary: Record<string, unknown>
  bundle: Record<string, unknown>
  attachments: AttachmentManifest[]
}

export interface UploadGrant {
  attachmentId: string
  method: 'PUT'
  url: string
  headers: Record<string, string>
  expiresInSeconds: number
}

export interface ProblemReportReceipt {
  id: string
  code: string
  finalizeToken: string
  uploads: UploadGrant[]
}

export interface FinalizeRequest {
  finalizeToken: string
  uploadedAttachmentIds?: string[]
}

export interface FinalizedProblemReport {
  id: string
  code: string
}

export type ProblemReportServerError =
  | 'invalid-request'
  | 'upload-missing'
  | 'invalid-finalize-token'
  | 'not-found'
  | 'already-finalized'
  | 'payload-too-large'
  | 'rate-limited'
  | 'storage-unavailable'

export const problemReportsUrl = (serverUrl: string) =>
  `${serverUrl.replace(/\/+$/, '')}/api/problem-reports`

export const finalizeProblemReportUrl = (serverUrl: string, reportId: string) =>
  `${problemReportsUrl(serverUrl)}/${encodeURIComponent(reportId)}/finalize`

export const utf8Bytes = (value: string) => new TextEncoder().encode(value).byteLength
