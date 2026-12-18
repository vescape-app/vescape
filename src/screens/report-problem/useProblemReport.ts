import { useAuth, useUser } from '@clerk/expo'
import * as DocumentPicker from 'expo-document-picker'
import { File, UploadType } from 'expo-file-system'
import * as ImagePicker from 'expo-image-picker'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Platform } from 'react-native'
import {
  getRideHistoryPage,
  listDebugRecordings,
  type DebugRecording,
  type RideHistorySession,
} from 'vescape-core'

import { SERVER_URL } from '@/config/server'
import { generateId } from '@/helpers/id'
import {
  collectBundle,
  fitRequest,
  ReportTooLargeError,
  type RideBundleEntry,
} from '@/screens/report-problem/problemReportBundle'
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_CONTACT_LENGTH,
  MAX_FILENAME_LENGTH,
  MAX_MESSAGE_LENGTH,
  utf8Bytes,
  type ProblemReportCategory,
} from '@/screens/report-problem/problemReportProtocol'
import {
  appVersion,
  bundleSources,
  exportRecordingAttachment,
  exportRideAttachment,
  fileBytes,
} from '@/screens/report-problem/problemReportSources'
import {
  ProblemReportSendError,
  sendProblemReport,
  type FileUpload,
  type PreparedAttachment,
  type SendFailure,
  type SendProgress,
} from '@/screens/report-problem/sendProblemReport'

export const MAX_RIDES = 3
const PICKER_LIST_LIMIT = 6

export type ReportStep = 0 | 1 | 2

export interface DraftFile {
  key: string
  uri: string
  filename: string
  contentType: string | null
  bytes: number
  preview: 'image' | 'video' | 'file'
}

export type ReportPhase =
  | { kind: 'form' }
  | { kind: 'uploading'; progress: SendProgress | null }
  | { kind: 'success'; code: string }
  | { kind: 'error'; failure: SendFailure; progress: SendProgress | null }

export interface IncludeOptions {
  diagnosticEvents: boolean
  appSettings: boolean
  boards: boolean
}

const fileUploader = ({ uri, url, headers, signal, onProgress }: FileUpload) =>
  new File(uri)
    .createUploadTask(url, {
      httpMethod: 'PUT',
      uploadType: UploadType.BINARY_CONTENT,
      headers,
      signal,
      onProgress: ({ bytesSent }) => onProgress(bytesSent),
    })
    .uploadAsync()

const clampFilename = (name: string) => {
  const trimmed = name.trim() || 'file'
  if (trimmed.length <= MAX_FILENAME_LENGTH) return trimmed
  const dot = trimmed.lastIndexOf('.')
  const extension = dot > 0 && trimmed.length - dot <= 16 ? trimmed.slice(dot) : ''
  return trimmed.slice(0, MAX_FILENAME_LENGTH - extension.length) + extension
}

export function useProblemReport() {
  const { getToken, isSignedIn } = useAuth()
  const { user } = useUser()
  const accountEmail = user?.primaryEmailAddress?.emailAddress ?? null

  const [step, setStep] = useState<ReportStep>(0)
  const [category, setCategory] = useState<ProblemReportCategory | null>(null)
  const [message, setMessage] = useState('')
  const [contact, setContact] = useState('')
  const contactEdited = useRef(false)
  const [files, setFiles] = useState<DraftFile[]>([])
  const [fileNotice, setFileNotice] = useState<string | null>(null)
  const [include, setInclude] = useState<IncludeOptions>({
    diagnosticEvents: true,
    appSettings: true,
    boards: true,
  })
  const [rides, setRides] = useState<RideHistorySession[]>([])
  const [recordings, setRecordings] = useState<DebugRecording[]>([])
  const [ridesOn, setRidesOn] = useState(false)
  const [recordingsOn, setRecordingsOn] = useState(false)
  const [rideIds, setRideIds] = useState<string[]>([])
  const [recordingNames, setRecordingNames] = useState<string[]>([])
  const [phase, setPhase] = useState<ReportPhase>({ kind: 'form' })
  const abort = useRef<AbortController | null>(null)

  useEffect(() => {
    if (accountEmail && !contactEdited.current) setContact(accountEmail)
  }, [accountEmail])

  useEffect(() => {
    let active = true
    void getRideHistoryPage({ limit: PICKER_LIST_LIMIT }).then(
      (page) => active && setRides(page.sessions),
      () => active && setRides([]),
    )
    void listDebugRecordings().then(
      (list) =>
        active &&
        setRecordings(
          [...list].sort((a, b) => b.createdAt - a.createdAt).slice(0, PICKER_LIST_LIMIT),
        ),
      () => active && setRecordings([]),
    )
    return () => {
      active = false
      abort.current?.abort()
    }
  }, [])

  const selectedRideIds = useMemo(() => (ridesOn ? rideIds : []), [rideIds, ridesOn])
  const selectedRecordingNames = useMemo(
    () => (recordingsOn ? recordingNames : []),
    [recordingNames, recordingsOn],
  )
  const attachmentCount = files.length + selectedRideIds.length + selectedRecordingNames.length
  const slotsLeft = MAX_ATTACHMENTS - attachmentCount

  const addFiles = useCallback(
    (picked: Omit<DraftFile, 'key'>[]) => {
      const fitting = picked.filter((file) => file.bytes > 0 && file.bytes <= MAX_ATTACHMENT_BYTES)
      const accepted = fitting.slice(0, Math.max(0, slotsLeft))
      const notices = [
        fitting.length < picked.length ? 'Files must be between 1 byte and 1 GB.' : null,
        accepted.length < fitting.length ? `Up to ${MAX_ATTACHMENTS} files per report.` : null,
      ].filter(Boolean)
      setFileNotice(notices.length > 0 ? notices.join(' ') : null)
      setFiles((current) => [
        ...current,
        ...accepted.map((file) => ({ ...file, key: generateId() })),
      ])
    },
    [slotsLeft],
  )

  const pickMedia = useCallback(async () => {
    if (slotsLeft <= 0) return
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsMultipleSelection: true,
      selectionLimit: slotsLeft,
      quality: 1,
    })
    if (result.canceled) return
    addFiles(
      result.assets.map((asset) => ({
        uri: asset.uri,
        filename: clampFilename(asset.fileName ?? asset.uri.split('/').pop() ?? 'media'),
        contentType: asset.mimeType ?? null,
        bytes: asset.fileSize ?? fileBytes(asset.uri),
        preview: asset.type === 'video' ? 'video' : 'image',
      })),
    )
  }, [addFiles, slotsLeft])

  const pickFile = useCallback(async () => {
    if (slotsLeft <= 0) return
    const result = await DocumentPicker.getDocumentAsync({
      type: '*/*',
      multiple: true,
      copyToCacheDirectory: true,
    })
    if (result.canceled) return
    addFiles(
      result.assets.map((asset) => ({
        uri: asset.uri,
        filename: clampFilename(asset.name),
        contentType: asset.mimeType ?? null,
        bytes: asset.size ?? fileBytes(asset.uri),
        preview: asset.mimeType?.startsWith('image/') ? 'image' : 'file',
      })),
    )
  }, [addFiles, slotsLeft])

  const removeFile = useCallback((key: string) => {
    setFileNotice(null)
    setFiles((current) => current.filter((file) => file.key !== key))
  }, [])

  const toggleRides = useCallback(() => {
    if (ridesOn) return setRidesOn(false)
    const first = rides[0]
    if (!first || slotsLeft <= 0) return
    setRidesOn(true)
    setRideIds((ids) => (ids.length > 0 ? ids.slice(0, slotsLeft) : [first.id]))
  }, [rides, ridesOn, slotsLeft])

  const toggleRecordings = useCallback(() => {
    if (recordingsOn) return setRecordingsOn(false)
    const first = recordings[0]
    if (!first || slotsLeft <= 0) return
    setRecordingsOn(true)
    setRecordingNames((names) => (names.length > 0 ? names.slice(0, slotsLeft) : [first.name]))
  }, [recordings, recordingsOn, slotsLeft])

  const toggleRide = useCallback(
    (id: string) => {
      const next = rideIds.includes(id)
        ? rideIds.filter((rideId) => rideId !== id)
        : rideIds.length < MAX_RIDES && slotsLeft > 0
          ? [...rideIds, id]
          : rideIds
      setRideIds(next)
      if (next.length === 0) setRidesOn(false)
    },
    [rideIds, slotsLeft],
  )

  const toggleRecording = useCallback(
    (name: string) => {
      const next = recordingNames.includes(name)
        ? recordingNames.filter((recordingName) => recordingName !== name)
        : slotsLeft > 0
          ? [...recordingNames, name]
          : recordingNames
      setRecordingNames(next)
      if (next.length === 0) setRecordingsOn(false)
    },
    [recordingNames, slotsLeft],
  )

  const send = useCallback(async () => {
    if (!category || message.trim() === '') return
    const controller = new AbortController()
    abort.current?.abort()
    abort.current = controller
    setPhase({ kind: 'uploading', progress: null })
    let lastProgress: SendProgress | null = null
    try {
      const chosenRides = rides.filter((ride) => selectedRideIds.includes(ride.id))
      const chosenRecordings = recordings.filter((recording) =>
        selectedRecordingNames.includes(recording.name),
      )
      const exportedRides = await Promise.all(
        chosenRides.map((ride, index) => exportRideAttachment(ride, `Ride ${index + 1}`)),
      )
      const exportedRecordings = await Promise.all(
        chosenRecordings.map((recording, index) =>
          exportRecordingAttachment(recording, `Debug Recording ${index + 1}`),
        ),
      )
      const rideEntries: RideBundleEntry[] = exportedRides.map(({ entry }) => entry)
      const userFiles: PreparedAttachment[] = files.map((file) => ({
        key: file.key,
        kind: 'attachment',
        label: file.filename,
        uri: file.uri,
        filename: file.filename,
        contentType: file.contentType,
        bytes: file.bytes,
      }))
      const attachments = [
        ...exportedRides.map(({ attachment }) => attachment),
        ...exportedRecordings,
        ...userFiles,
      ].filter((attachment) => attachment.bytes > 0 && attachment.bytes <= MAX_ATTACHMENT_BYTES)
      const { bundle, deviceSummary } = await collectBundle(
        bundleSources,
        {
          includeDiagnosticEvents: include.diagnosticEvents,
          includeAppSettings: include.appSettings,
          includeBoards: include.boards,
        },
        { rides: rideEntries, debugRecordings: chosenRecordings },
        Date.now(),
      )
      const request = fitRequest({
        source: 'app',
        category,
        message: message.trim().slice(0, MAX_MESSAGE_LENGTH),
        contact: contact.trim().slice(0, MAX_CONTACT_LENGTH) || null,
        appVersion,
        platform: Platform.OS,
        deviceSummary,
        bundle,
        attachments: [],
      })
      const result = await sendProblemReport({
        request,
        requestBytes: utf8Bytes(JSON.stringify(request)),
        files: attachments,
        deps: {
          serverUrl: SERVER_URL,
          fetch: (url, init) => fetch(url, init),
          uploadFile: fileUploader,
          authToken: async () => (isSignedIn ? await getToken() : null),
        },
        signal: controller.signal,
        onProgress: (progress) => {
          lastProgress = progress
          if (!controller.signal.aborted) setPhase({ kind: 'uploading', progress })
        },
      })
      if (!controller.signal.aborted) setPhase({ kind: 'success', code: result.code })
    } catch (error) {
      if (controller.signal.aborted) return
      const failure =
        error instanceof ProblemReportSendError
          ? error.failure
          : error instanceof ReportTooLargeError
            ? 'too-large'
            : 'network'
      setPhase({ kind: 'error', failure, progress: lastProgress })
    }
  }, [
    category,
    contact,
    files,
    getToken,
    include,
    isSignedIn,
    message,
    recordings,
    rides,
    selectedRecordingNames,
    selectedRideIds,
  ])

  const cancel = useCallback(() => {
    abort.current?.abort()
    abort.current = null
    setPhase({ kind: 'form' })
  }, [])

  return {
    step,
    setStep,
    category,
    setCategory,
    message,
    setMessage,
    contact,
    setContact: (value: string) => {
      contactEdited.current = true
      setContact(value)
    },
    contactFromAccount: accountEmail != null && contact === accountEmail,
    files,
    fileNotice,
    pickMedia,
    pickFile,
    removeFile,
    slotsLeft,
    attachmentCount,
    include,
    setInclude,
    rides,
    recordings,
    ridesOn,
    recordingsOn,
    selectedRideIds,
    selectedRecordingNames,
    toggleRides,
    toggleRecordings,
    toggleRide,
    toggleRecording,
    phase,
    send,
    cancel,
    backToForm: () => setPhase({ kind: 'form' }),
  }
}

export type ProblemReport = ReturnType<typeof useProblemReport>
