import { DASH } from '../../src/helpers/format.ts'
import { sendToOpenTesting } from './flows/open'
import React, { useEffect, useRef, useState } from 'react'
import { Box, render, Text, useApp, useInput } from 'ink'
import type { ProductionOperation, ReleaseManifest, WorkflowJob, WorkflowRun } from './contracts'
import { releaseOutcome } from './contracts'
import {
  canonicalNotesPath,
  createDispatchPayload,
  createPromotionDispatchPayload,
  createProductionDispatchPayload,
  describeSourceRef,
  type SourceRefPreview,
  dispatchInternalBuild,
  dispatchIosInternalBuild,
  dispatchOpenPromotion,
  dispatchProduction,
  downloadManifest,
  downloadPromotionManifest,
  downloadProductionManifest,
  failedWorkflowJobs,
  findDispatchedIosRun,
  findDispatchedRun,
  findPromotionRun,
  findProductionRun,
  getWorkflowRun,
  getWorkflowJobs,
  listInternalCandidates,
  listInternalWorkflowRuns,
  listProductionCandidates,
  marketingVersion,
  type ProductionCandidate,
  releaseTrackConfig,
  repositoryDefaultBranch,
  repositoryName,
  resolveSourceSha,
  retryFailedJobs,
  verifyGhAuthentication,
  verifyRemoteCommit,
} from './github'
import { publishGithubRelease } from './githubRelease'
import { syncServerContracts } from './serverContracts'
import { internalReleaseProgress, releaseWorkflowProgress, workflowElapsed } from './progress'
import {
  bumpMarketingVersion,
  currentMarketingVersion,
  type VersionBump,
  verifyReleasePreparationReady,
} from './prepare'
import { Dashboard } from './dashboard/Dashboard'
import {
  availableActions,
  defaultActionIndex,
  moreActions,
  type ActionId,
} from './dashboard/actions'
import { initialReleaseState, loadReleaseState, type ReleaseState } from './dashboard/state'
import { Confirm, Hint, isEnter, Menu, Rule } from './ui'
import type { Plan, ProductionPlan, PromotionPlan } from './flows/plans'

type Phase =
  | 'dashboard'
  | 'more'
  | 'technical'
  | 'version-bump'
  | 'build-source'
  | 'internal-runs'
  | 'checking'
  | 'candidate'
  | 'production-candidate'
  | 'confirm'
  | 'dispatching'
  | 'waiting'
  | 'running'
  | 'complete'
  | 'error'

const buildStepNames: Record<string, string> = {
  'Release gates': 'Check the app',
  'Build signed artifacts once': 'Build the app',
  'Upload phone internal': 'Upload the phone app',
  'Upload Wear internal': 'Upload the watch app',
  'Publish release manifest': 'Save the build results',
  'Waiting for runner': 'Waiting for a build machine',
}
const buildStepName = (name: string) => buildStepNames[name] ?? name

const versionBumps: readonly { bump: VersionBump; label: string }[] = [
  { bump: 'patch', label: 'Patch: fixes and small changes' },
  { bump: 'minor', label: 'Minor: new features' },
  { bump: 'major', label: 'Major: a major release' },
]

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))
const MAX_CONSECUTIVE_POLL_FAILURES = 6

const CONFIRM_INDEX = 0

export interface ReleaseCliOptions {
  initialPhase?: 'dashboard' | 'build-source'
  initialSourceRef?: string
}

export type ReleaseCliResult = { kind: 'exit' } | { kind: 'prepare'; bump: VersionBump }

interface AppProps extends ReleaseCliOptions {
  finish: (result: ReleaseCliResult) => void
}

function App({ finish, initialPhase = 'dashboard', initialSourceRef }: AppProps) {
  const { exit } = useApp()
  const initialRef =
    initialSourceRef ?? process.argv.find((value) => value.startsWith('--sha='))?.slice(6) ?? 'HEAD'
  const [sourceRef, setSourceRef] = useState(initialRef)
  const [sourceRefEdited, setSourceRefEdited] = useState(false)
  const [sourcePreview, setSourcePreview] = useState<SourceRefPreview | null>(null)
  const [sourceChecking, setSourceChecking] = useState(false)
  const [phase, setPhase] = useState<Phase>(initialPhase)
  const [status, setStatus] = useState('')
  const [activity, setActivity] = useState('Release')
  const [releaseState, setReleaseState] = useState<ReleaseState>(initialReleaseState)
  const [index, setIndex] = useState(0)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [promotionPlan, setPromotionPlan] = useState<PromotionPlan | null>(null)
  const [productionPlan, setProductionPlan] = useState<ProductionPlan | null>(null)
  const [candidates, setCandidates] = useState<ReleaseManifest[]>([])
  const [productionCandidates, setProductionCandidates] = useState<ProductionCandidate[]>([])
  const [internalRuns, setInternalRuns] = useState<WorkflowRun[]>([])
  const [internalRunsRepo, setInternalRunsRepo] = useState('')
  const [workflowJobs, setWorkflowJobs] = useState<WorkflowJob[]>([])
  const [watchedRun, setWatchedRun] = useState<WorkflowRun | null>(null)
  const [clock, setClock] = useState(Date.now())
  const [currentVersion, setCurrentVersion] = useState('')
  const [run, setRun] = useState<{ id: number; url: string } | null>(null)
  const [iosRun, setIosRun] = useState<{ id: number; url: string } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [retryRunId, setRetryRunId] = useState<number | null>(null)
  const inputTransitioning = useRef(false)
  const retryContext = useRef<{ repo: string; finish: (run: WorkflowRun) => Promise<void> } | null>(
    null,
  )

  useEffect(() => {
    inputTransitioning.current = false
  }, [phase])

  const goto = (next: Phase, nextIndex = 0) => {
    setIndex(nextIndex)
    setPhase(next)
  }

  const fail = (caught: unknown) => {
    setError(caught instanceof Error ? caught.message : String(caught))
    goto('error')
  }

  const gotoBuildSource = () => {
    setSourceRefEdited(false)
    goto('build-source')
  }

  const loadDashboard = () => {
    setReleaseState(initialReleaseState())
    setStatus('')
    setRun(null)
    setIosRun(null)
    setWatchedRun(null)
    setWorkflowJobs([])
    setRetryRunId(null)
    setError(null)
    goto('dashboard')
    void loadReleaseState((patch) => setReleaseState((previous) => ({ ...previous, ...patch })))
  }

  useEffect(() => {
    if (initialPhase === 'dashboard') loadDashboard()
    else if (initialSourceRef) void prepare(true)
  }, [])

  useEffect(() => {
    if (phase !== 'build-source') return
    let active = true
    setSourceChecking(true)
    const timer = setTimeout(() => {
      void describeSourceRef(sourceRef).then((preview) => {
        if (!active) return
        setSourcePreview(preview)
        setSourceChecking(false)
      })
    }, 120)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [phase, sourceRef])

  const actions = availableActions(releaseState)
  const advancedActions = moreActions(releaseState)

  const activeRunId = releaseState.activeRun?.id ?? null
  useEffect(() => {
    if (phase === 'dashboard') setIndex(defaultActionIndex(actions, releaseState))
  }, [activeRunId])

  const prepareVersionMenu = async () => {
    goto('checking')
    setStatus('Checking for unfinished changes…')
    try {
      await verifyReleasePreparationReady()
      setCurrentVersion(await currentMarketingVersion())
      setStatus('')
      goto('version-bump')
    } catch (caught) {
      fail(caught)
    }
  }

  const prepare = async (autoDispatch = false) => {
    goto('checking')
    setStatus('Checking the build source and GitHub connection…')
    try {
      await verifyGhAuthentication()
      const repo = await repositoryName()
      const workflowRef = await repositoryDefaultBranch(repo)
      const sourceSha = await resolveSourceSha(sourceRef)
      await verifyRemoteCommit(repo, sourceSha)
      const version = await marketingVersion(repo, sourceSha)
      const nextPlan: Plan = {
        repo,
        workflowRef,
        sourceSha,
        marketingVersion: version,
        requestId: crypto.randomUUID(),
      }
      setPlan(nextPlan)
      setStatus('')
      if (autoDispatch) void dispatch(nextPlan)
      else goto('confirm')
    } catch (caught) {
      fail(caught)
    }
  }

  const preparePromotion = async (chooseCandidate = false) => {
    goto('checking')
    setStatus('Checking the selected build…')
    try {
      await verifyGhAuthentication()
      const repo = await repositoryName()
      const [available, tracks, workflowRef] = await Promise.all([
        chooseCandidate
          ? listInternalCandidates(repo)
          : releaseState.internal
            ? downloadManifest(releaseState.internal.runId).then((candidate) => [candidate])
            : Promise.resolve([]),
        releaseTrackConfig(repo),
        repositoryDefaultBranch(repo),
      ])
      if (available.length === 0)
        throw new Error('No uploaded builds are available for Open testing.')
      setCandidates(available)
      const nextPlan: PromotionPlan = {
        repo,
        workflowRef,
        candidate: available[0],
        requestId: crypto.randomUUID(),
        notesPath: '',
        tracks,
      }
      setPromotionPlan(nextPlan)
      if (chooseCandidate) {
        setStatus('')
        goto('candidate')
      } else {
        await sendOpenCandidate(nextPlan)
      }
    } catch (caught) {
      fail(caught)
    }
  }

  const sendOpenCandidate = async (promotion: PromotionPlan) => {
    await sendToOpenTesting(
      promotion.candidate,
      (candidate) =>
        canonicalNotesPath(promotion.repo, candidate.marketingVersion, candidate.sourceSha),
      async (candidate, notesPath) => {
        const ready = { ...promotion, candidate, notesPath }
        setPromotionPlan(ready)
        await promote(ready)
      },
    )
  }

  const confirmPromotionCandidate = async (candidateIndex: number) => {
    const candidate = candidates[candidateIndex]
    if (!promotionPlan || !candidate) return
    goto('checking')
    setStatus('Checking release notes…')
    try {
      await sendOpenCandidate({ ...promotionPlan, candidate })
    } catch (caught) {
      fail(caught)
    }
  }

  const applyProductionCandidate = async (
    basePlan: ProductionPlan,
    candidate: ProductionCandidate,
  ) => {
    setStatus(`Checking release notes for ${candidate.manifest.marketingVersion}…`)
    const notesPath = await canonicalNotesPath(
      basePlan.repo,
      candidate.manifest.marketingVersion,
      candidate.manifest.sourceSha,
    )
    const next = { ...basePlan, candidate, notesPath }
    setProductionPlan(next)
    setStatus('')
    await runProduction(next)
  }

  const prepareProduction = async (operation: ProductionOperation, chooseCandidate = false) => {
    goto('checking')
    setStatus('Checking builds available in Open testing…')
    try {
      await verifyGhAuthentication()
      const repo = await repositoryName()
      const [available, tracks, workflowRef] = await Promise.all([
        listProductionCandidates(repo),
        releaseTrackConfig(repo),
        repositoryDefaultBranch(repo),
      ])
      if (available.length === 0)
        throw new Error('No builds are ready to publish from Open testing.')
      const basePlan: ProductionPlan = {
        repo,
        workflowRef,
        candidate: available[0],
        requestId: crypto.randomUUID(),
        notesPath: '',
        tracks,
        operation,
      }
      if (operation === 'promote') {
        if (chooseCandidate) {
          setProductionCandidates(available)
          setProductionPlan(basePlan)
          setStatus('')
          goto('production-candidate')
          return
        }
        await applyProductionCandidate(basePlan, available[0])
        return
      }
      const live = releaseState.production
      const target = live
        ? available.find((candidate) => candidate.openPromotionRunId === live.openPromotionRunId)
        : undefined
      if (!target)
        throw new Error(
          live
            ? `Could not find the build record for the current production release. Check its GitHub progress link.`
            : 'No production release has been recorded yet.',
        )
      await applyProductionCandidate(basePlan, target)
    } catch (caught) {
      fail(caught)
    }
  }

  const confirmProductionCandidate = async (candidateIndex: number) => {
    const candidate = productionCandidates[candidateIndex]
    if (!productionPlan || !candidate) return
    goto('checking')
    try {
      await applyProductionCandidate(productionPlan, candidate)
    } catch (caught) {
      fail(caught)
    }
  }

  const prepareInternalRuns = async () => {
    goto('checking')
    setStatus('Finding recent Internal releases…')
    try {
      await verifyGhAuthentication()
      const repo = await repositoryName()
      const available = await listInternalWorkflowRuns(repo)
      if (available.length === 0) throw new Error('No previous Internal builds were found.')
      setInternalRunsRepo(repo)
      setInternalRuns(available)
      setStatus('')
      goto('internal-runs')
    } catch (caught) {
      fail(caught)
    }
  }

  const finishInternalRun = async (repo: string, workflowRun: WorkflowRun) => {
    setStatus('Checking the upload results…')
    let manifest
    try {
      manifest = await downloadManifest(workflowRun.id)
    } catch (manifestError) {
      if (workflowRun.conclusion !== 'success') {
        const failedJobs = await failedWorkflowJobs(repo, workflowRun.id)
        throw new Error(
          `Build failed${failedJobs.length > 0 ? ` in ${failedJobs.join(', ')}` : ''}. ${workflowRun.html_url}`,
        )
      }
      throw manifestError
    }
    const outcome = releaseOutcome(manifest)
    if (outcome.kind === 'success') {
      setStatus('Ready for Internal testing')
    } else if (outcome.kind === 'partial') {
      setStatus(`${outcome.succeeded} uploaded; ${outcome.failed} failed`)
      setRetryRunId(workflowRun.id)
    } else {
      setStatus('Both internal uploads failed')
      setRetryRunId(workflowRun.id)
    }
    goto('complete')
  }

  const watchReleaseRun = async (repo: string, initialRun: WorkflowRun) => {
    let workflowRun = initialRun
    setRetryRunId(null)
    setRun({ id: workflowRun.id, url: workflowRun.html_url })
    setWatchedRun(workflowRun)
    setWorkflowJobs(await getWorkflowJobs(repo, workflowRun.id))
    setClock(Date.now())
    goto('running')
    let consecutivePollFailures = 0
    while (workflowRun.status !== 'completed') {
      await sleep(10_000)
      try {
        const [nextRun, jobs] = await Promise.all([
          getWorkflowRun(repo, workflowRun.id),
          getWorkflowJobs(repo, workflowRun.id),
        ])
        consecutivePollFailures = 0
        workflowRun = nextRun
        setWatchedRun(nextRun)
        setWorkflowJobs(jobs)
      } catch (caught) {
        consecutivePollFailures += 1
        if (consecutivePollFailures >= MAX_CONSECUTIVE_POLL_FAILURES) throw caught
      }
    }
    if (workflowRun.conclusion !== 'success') setRetryRunId(workflowRun.id)
    return workflowRun
  }

  const watchInternalRun = async (repo: string, initialRun: WorkflowRun) => {
    setActivity('Android build')
    retryContext.current = { repo, finish: (finished) => finishInternalRun(repo, finished) }
    setStatus('Building and uploading for Internal testing…')
    const finished = await watchReleaseRun(repo, initialRun)
    await finishInternalRun(repo, finished)
  }

  const resumeInternalRun = async (runIndex: number) => {
    const selected = internalRuns[runIndex]
    if (!selected || !internalRunsRepo) return
    goto('checking')
    setStatus('Checking build progress…')
    try {
      const current = await getWorkflowRun(internalRunsRepo, selected.id)
      await watchInternalRun(internalRunsRepo, current)
    } catch (caught) {
      fail(caught)
    }
  }

  const continueActiveRun = async () => {
    if (!releaseState.repo || !releaseState.activeRun) return
    goto('checking')
    setStatus('Checking build progress…')
    try {
      const current = await getWorkflowRun(releaseState.repo, releaseState.activeRun.id)
      await watchInternalRun(releaseState.repo, current)
    } catch (caught) {
      fail(caught)
    }
  }

  const reviewFailedRun = async () => {
    if (!releaseState.repo || !releaseState.failedRun) return
    goto('checking')
    setStatus('Checking what went wrong…')
    try {
      const latest = await getWorkflowRun(releaseState.repo, releaseState.failedRun.id)
      await watchInternalRun(releaseState.repo, latest)
    } catch (caught) {
      fail(caught)
    }
  }

  const dispatch = async (confirmedPlan: Plan) => {
    goto('dispatching')
    setStatus(`Publishing the v${confirmedPlan.marketingVersion} GitHub release…`)
    try {
      await publishGithubRelease(confirmedPlan.repo, confirmedPlan)
      setStatus(`Checking vescape-server sync contracts for v${confirmedPlan.marketingVersion}…`)
      const contractSync = await syncServerContracts(confirmedPlan)
      setStatus(
        contractSync === 'updated'
          ? 'Server sync contracts updated. Starting Android and iOS builds…'
          : contractSync === 'skipped'
            ? 'Server sync contracts skipped. Starting Android and iOS builds…'
            : 'Server sync contracts already up to date. Starting Android and iOS builds…',
      )
      const payload = createDispatchPayload(
        confirmedPlan.sourceSha,
        confirmedPlan.requestId,
        confirmedPlan.workflowRef,
      )
      setIosRun(null)
      await dispatchInternalBuild(confirmedPlan.repo, payload)
      await dispatchIosInternalBuild(confirmedPlan.repo, payload)
      goto('waiting')
      setStatus('Waiting for GitHub to start the builds…')
      let workflowRun = null
      let iosWorkflowRun = null
      for (let attempt = 0; attempt < 30 && !(workflowRun && iosWorkflowRun); attempt += 1) {
        if (!workflowRun)
          workflowRun = await findDispatchedRun(confirmedPlan.repo, confirmedPlan.requestId)
        if (!iosWorkflowRun)
          iosWorkflowRun = await findDispatchedIosRun(confirmedPlan.repo, confirmedPlan.requestId)
        if (!(workflowRun && iosWorkflowRun)) await sleep(2_000)
      }
      if (iosWorkflowRun) setIosRun({ id: iosWorkflowRun.id, url: iosWorkflowRun.html_url })
      if (!workflowRun)
        throw new Error(
          'GitHub accepted the build request, but has not reported progress yet. Check GitHub before starting another build.',
        )
      await watchInternalRun(confirmedPlan.repo, workflowRun)
    } catch (caught) {
      fail(caught)
    }
  }

  const finishOpenRun = async (workflowRun: WorkflowRun) => {
    setStatus('Checking whether phone and watch are available to testers…')
    const manifest = await downloadPromotionManifest(workflowRun.id)
    setStatus(
      manifest.phone.status === 'failed' || manifest.wear.status === 'failed'
        ? 'Open testing was not fully updated. Retry the failed steps.'
        : manifest.marketingVersion + ' is available in Open testing on phone and watch.',
    )
    if (manifest.phone.status === 'failed' || manifest.wear.status === 'failed') {
      setRetryRunId(workflowRun.id)
    }
    goto('complete')
  }

  const promote = async (confirmedPlan: PromotionPlan) => {
    setActivity('Open testing update')
    retryContext.current = { repo: confirmedPlan.repo, finish: finishOpenRun }
    goto('dispatching')
    setStatus(`Sending ${confirmedPlan.candidate.marketingVersion} to Open testing…`)
    try {
      await dispatchOpenPromotion(
        confirmedPlan.repo,
        createPromotionDispatchPayload(
          confirmedPlan.candidate,
          confirmedPlan.requestId,
          confirmedPlan.workflowRef,
        ),
      )
      goto('waiting')
      setStatus('Starting Open testing promotion…')
      let workflowRun = null
      for (let attempt = 0; attempt < 30 && !workflowRun; attempt += 1) {
        workflowRun = await findPromotionRun(confirmedPlan.repo, confirmedPlan.requestId)
        if (!workflowRun) await sleep(2_000)
      }
      if (!workflowRun)
        throw new Error(
          'GitHub accepted the request, but has not reported progress yet. Check GitHub before sending again.',
        )
      workflowRun = await watchReleaseRun(confirmedPlan.repo, workflowRun)
      await finishOpenRun(workflowRun)
    } catch (caught) {
      fail(caught)
    }
  }

  const finishProductionRun = async (workflowRun: WorkflowRun) => {
    setStatus('Checking what is live on Google Play…')
    const manifest = await downloadProductionManifest(workflowRun.id)
    setStatus(
      manifest.phone.status === 'failed' || manifest.wear.status === 'failed'
        ? 'Google Play was not fully updated. Retry the failed steps.'
        : manifest.githubRelease === 'failed'
          ? 'Google Play is updated, but updating the GitHub release failed.'
          : manifest.marketingVersion + ' is live on Google Play for phone and watch.',
    )
    if (
      manifest.phone.status === 'failed' ||
      manifest.wear.status === 'failed' ||
      manifest.githubRelease === 'failed'
    ) {
      setRetryRunId(workflowRun.id)
    }
    goto('complete')
  }

  const runProduction = async (confirmedPlan: ProductionPlan) => {
    setActivity(
      confirmedPlan.operation === 'status' ? 'Release status check' : 'Production release',
    )
    retryContext.current = { repo: confirmedPlan.repo, finish: finishProductionRun }
    goto('dispatching')
    setStatus(`Starting the Google Play update…`)
    try {
      await dispatchProduction(
        confirmedPlan.repo,
        createProductionDispatchPayload(
          confirmedPlan.candidate,
          confirmedPlan.operation,
          confirmedPlan.requestId,
          confirmedPlan.workflowRef,
        ),
      )
      goto('waiting')
      setStatus('Waiting for GitHub to start the production update…')
      let workflowRun = null
      for (let attempt = 0; attempt < 30 && !workflowRun; attempt += 1) {
        workflowRun = await findProductionRun(confirmedPlan.repo, confirmedPlan.requestId)
        if (!workflowRun) await sleep(2_000)
      }
      if (!workflowRun)
        throw new Error(
          'GitHub accepted the request, but has not reported progress yet. Check GitHub before publishing again.',
        )
      workflowRun = await watchReleaseRun(confirmedPlan.repo, workflowRun)
      await finishProductionRun(workflowRun)
    } catch (caught) {
      fail(caught)
    }
  }

  const startAction = (id: ActionId) => {
    if (id === 'watch') {
      if (releaseState.activeRun) void continueActiveRun()
      else if (releaseState.failedRun) void reviewFailedRun()
      else void prepareInternalRuns()
    } else if (id === 'promote-open') void preparePromotion()
    else if (id === 'promote-production') void prepareProduction('promote')
    else if (id === 'status') void prepareProduction('status')
    else if (id === 'choose-open') void preparePromotion(true)
    else if (id === 'choose-production') void prepareProduction('promote', true)
    else if (id === 'build') gotoBuildSource()
    else if (id === 'continue-prepared') void prepare(true)
    else if (id === 'resume-draft' && releaseState.draft) {
      finish({ kind: 'prepare', bump: releaseState.draft.bump })
      exit()
    } else if (id === 'prepare') void prepareVersionMenu()
    else if (id === 'more') goto('more')
    else if (id === 'technical') goto('technical')
    else if (id === 'exit') {
      finish({ kind: 'exit' })
      exit()
    } else loadDashboard()
  }

  const moveIndex = (key: { upArrow: boolean; downArrow: boolean }, length: number) => {
    if (length === 0) return
    if (key.upArrow) setIndex((value) => (value - 1 + length) % length)
    else if (key.downArrow) setIndex((value) => (value + 1) % length)
  }

  useInput((input, key) => {
    const enter = isEnter(input, key)
    if (phase === 'dashboard' && releaseState.loading && !releaseState.error) return
    if (enter) {
      if (inputTransitioning.current) return
      inputTransitioning.current = true
    }
    if (phase === 'dashboard') {
      moveIndex(key, actions.length)
      if (enter && actions[index]) startAction(actions[index].id)
      else if (key.escape) {
        finish({ kind: 'exit' })
        exit()
      }
      return
    }
    if (phase === 'more') {
      moveIndex(key, advancedActions.length)
      if (enter && advancedActions[index]) startAction(advancedActions[index].id)
      else if (key.escape) goto('dashboard')
      return
    }
    if (phase === 'technical') {
      if (key.escape || enter) goto('more')
      return
    }
    if (phase === 'version-bump') {
      moveIndex(key, versionBumps.length)
      if (enter) {
        finish({ kind: 'prepare', bump: versionBumps[index].bump })
        exit()
      } else if (key.escape) loadDashboard()
      return
    }
    if (phase === 'build-source') {
      if (enter) {
        if (sourcePreview) void prepare()
        else inputTransitioning.current = false
      } else if (key.escape) loadDashboard()
      else if (key.backspace || key.delete) {
        setSourceRefEdited(true)
        setSourceRef((value) => (sourceRefEdited ? value.slice(0, -1) : ''))
      } else if (input && !key.ctrl && !key.meta) {
        const typed = input.replace(/[^\w./-]/g, '')
        if (typed) {
          setSourceRefEdited(true)
          setSourceRef((value) => (sourceRefEdited ? value + typed : typed))
        }
      }
      return
    }
    if (phase === 'candidate') {
      moveIndex(key, candidates.length)
      if (enter) void confirmPromotionCandidate(index)
      else if (key.escape) loadDashboard()
      return
    }
    if (phase === 'internal-runs') {
      moveIndex(key, internalRuns.length)
      if (enter) void resumeInternalRun(index)
      else if (key.escape) loadDashboard()
      return
    }
    if (phase === 'production-candidate') {
      moveIndex(key, productionCandidates.length)
      if (enter) void confirmProductionCandidate(index)
      else if (key.escape) loadDashboard()
      return
    }
    if (phase === 'confirm') {
      moveIndex(key, 2)
      if (enter) {
        if (index === CONFIRM_INDEX && plan) void dispatch(plan)
        else gotoBuildSource()
      } else if (key.escape) gotoBuildSource()
      return
    }
    if ((phase === 'complete' || phase === 'error') && retryRunId && input.toLowerCase() === 'r') {
      const context = retryContext.current
      if (!context) return
      const id = retryRunId
      setRetryRunId(null)
      setError(null)
      setWatchedRun(null)
      goto('waiting')
      setStatus('Retrying the failed steps…')
      void (async () => {
        const previous = await getWorkflowRun(context.repo, id)
        await retryFailedJobs(id)
        for (let attempt = 0; attempt < 30; attempt++) {
          const next = await getWorkflowRun(context.repo, id)
          if (
            next.status !== 'completed' ||
            (next.run_attempt ?? 1) > (previous.run_attempt ?? 1)
          ) {
            const finished = await watchReleaseRun(context.repo, next)
            await context.finish(finished)
            return
          }
          await sleep(2_000)
        }
        throw new Error(
          'GitHub accepted the retry but has not started it yet. Check the run on GitHub.',
        )
      })().catch(fail)
      return
    }
    if (phase === 'complete' || phase === 'error') {
      if (enter || key.escape) loadDashboard()
      else if (input === 'q') {
        finish({ kind: 'exit' })
        exit()
      }
    }
  })

  useEffect(() => {
    if (phase !== 'running' || !watchedRun) return
    const timer = setInterval(() => setClock(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [phase, watchedRun])

  const progress = watchedRun ? releaseWorkflowProgress(workflowJobs, watchedRun) : null
  const buildEstimate =
    watchedRun?.status !== 'completed' &&
    workflowJobs.some((job) => job.name === 'Build signed artifacts once')
      ? internalReleaseProgress(workflowJobs, clock).remaining
      : null

  return (
    <Box flexDirection="column" gap={1}>
      <Text bold color="cyan">
        Vescape · Releases{releaseState.repo ? `  ${releaseState.repo}` : ''}
      </Text>
      {phase === 'complete' && (
        <Text bold color={retryRunId ? 'red' : 'green'}>
          {retryRunId
            ? `✗ ${activity} did not fully complete`
            : `✓ ${activity} completed successfully`}
        </Text>
      )}
      {phase === 'error' && (
        <Text bold color="red">
          Could not finish this release step
        </Text>
      )}
      {status ? <Text>{status}</Text> : null}
      {phase === 'dashboard' && <Dashboard state={releaseState} actions={actions} index={index} />}
      {phase === 'more' && (
        <Box flexDirection="column">
          <Text bold>More options</Text>
          <Menu
            items={advancedActions.map((action) => ({ key: action.id, label: action.label }))}
            index={index}
          />
          <Hint>↑/↓ · Enter · Esc goes back</Hint>
        </Box>
      )}
      {phase === 'technical' && (
        <Box flexDirection="column">
          <Text bold>Technical details</Text>
          <Text>Repository: {releaseState.repo ?? DASH}</Text>
          <Text>Dev version: {releaseState.devVersion ?? DASH}</Text>
          <Text>
            Internal codes: {releaseState.internal?.phone ?? DASH} /{' '}
            {releaseState.internal?.wear ?? DASH}
          </Text>
          <Text>Internal run: {releaseState.internal?.runId ?? DASH}</Text>
          <Text>Open run: {releaseState.open?.runId ?? DASH}</Text>
          <Text>Production run: {releaseState.production?.runId ?? DASH}</Text>
          <Hint>Enter or Esc goes back</Hint>
        </Box>
      )}
      {phase === 'version-bump' && (
        <Box flexDirection="column">
          <Text bold>What kind of release is this?</Text>
          <Menu
            items={versionBumps.map((item) => ({
              key: item.bump,
              label: `${item.label}: ${currentVersion} → ${bumpMarketingVersion(currentVersion, item.bump)}`,
            }))}
            index={index}
          />
          <Hint>↑/↓ · Enter · Esc goes back</Hint>
        </Box>
      )}
      {phase === 'build-source' && (
        <Box flexDirection="column">
          <Text bold>Build and send to Internal</Text>
          <Text>
            Source commit: <Text color="yellow">{sourceRef || ' '}</Text>
            {sourceRefEdited ? '' : ' (typing replaces this)'}
          </Text>
          {sourcePreview ? (
            <Text color={sourcePreview.releasedBranch ? 'green' : 'yellow'}>
              {sourcePreview.sha.slice(0, 12)} {sourcePreview.subject}
              {sourcePreview.releasedBranch ? '' : ' · not on origin/main'}
            </Text>
          ) : (
            <Text color={sourceChecking ? 'gray' : 'red'}>
              {sourceChecking ? 'Resolving…' : 'Unknown ref · nothing to build'}
            </Text>
          )}
          <Hint>Type a git ref or SHA · Enter continues · Esc cancels</Hint>
        </Box>
      )}
      {phase === 'internal-runs' && (
        <Box flexDirection="column">
          <Text bold>Watch / resume an Internal release</Text>
          <Menu
            items={internalRuns.map((workflowRun) => ({
              key: String(workflowRun.id),
              label: `#${workflowRun.run_number ?? workflowRun.id}`,
              detail: `${
                workflowRun.status === 'completed'
                  ? (workflowRun.conclusion ?? 'completed')
                  : workflowRun.status.replace('_', ' ')
              } · ${workflowElapsed(workflowRun, clock)} · ${workflowRun.head_sha?.slice(0, 12) ?? 'SHA unknown'}`,
            }))}
            index={index}
          />
          <Hint>Newest first · ↑/↓ · Enter watches · Esc goes back</Hint>
        </Box>
      )}
      {phase === 'candidate' && (
        <Box flexDirection="column">
          <Text bold>Promote Internal → Open testing</Text>
          <Menu
            items={candidates.map((candidate) => ({
              key: String(candidate.workflow.runId),
              label: `v${candidate.marketingVersion}`,
              detail: `${candidate.sourceSha.slice(0, 12)} · phone ${candidate.versionCodes.phone} · Wear ${candidate.versionCodes.wear} · run ${candidate.workflow.runId}`,
            }))}
            index={index}
          />
          <Hint>↑/↓ · Enter selects · Esc cancels</Hint>
        </Box>
      )}
      {phase === 'production-candidate' && (
        <Box flexDirection="column">
          <Text bold>Promote Open → Production</Text>
          <Menu
            items={productionCandidates.map((candidate) => ({
              key: String(candidate.openPromotionRunId),
              label: `v${candidate.manifest.marketingVersion}`,
              detail: `${candidate.manifest.sourceSha.slice(0, 12)} · phone ${candidate.manifest.versionCodes.phone} · Wear ${candidate.manifest.versionCodes.wear} · open proof ${candidate.openPromotionRunId}`,
            }))}
            index={index}
          />
          <Hint>Builds available in Open testing · ↑/↓ · Enter · Esc goes back</Hint>
        </Box>
      )}
      {plan && phase === 'confirm' && (
        <Confirm
          title="Build and send to Internal"
          fields={[
            { label: 'Repository', value: plan.repo },
            {
              label: 'Workflows',
              value: `${plan.workflowRef}:.github/workflows/release-android.yml + release-ios.yml`,
            },
            { label: 'Source SHA', value: plan.sourceSha },
            { label: 'Marketing version', value: plan.marketingVersion },
            {
              label: 'Destination',
              value: 'phone internal + Wear internal + TestFlight internal only',
            },
          ]}
          confirmLabel="Start build"
          index={index}
        />
      )}
      {['running', 'complete', 'error'].includes(phase) && watchedRun && progress && (
        <Box flexDirection="column">
          <Text>
            <Text color="cyan">[{progress.bar}]</Text> {progress.completed}/{progress.total} stages
          </Text>
          <Text>
            Now: <Text bold>{buildStepName(progress.current)}</Text>
          </Text>
          <Box flexDirection="column" marginTop={1}>
            {progress.stages.map((stage) => (
              <Text
                key={buildStepName(stage.name)}
                color={
                  stage.state === 'done'
                    ? 'green'
                    : stage.state === 'active'
                      ? 'cyan'
                      : stage.state === 'failed'
                        ? 'red'
                        : undefined
                }
                dimColor={stage.state === 'waiting' || stage.state === 'skipped'}
              >
                {stage.state === 'done'
                  ? '✓'
                  : stage.state === 'active'
                    ? '◆'
                    : stage.state === 'failed'
                      ? '✗'
                      : stage.state === 'skipped'
                        ? '–'
                        : '○'}{' '}
                {buildStepName(stage.name)}
              </Text>
            ))}
          </Box>
          <Text>
            {watchedRun.status === 'completed' ? 'Finished in' : 'Elapsed:'}{' '}
            {workflowElapsed(watchedRun, clock)}
            {buildEstimate ? ` · Remaining: ${buildEstimate}` : null}
          </Text>
        </Box>
      )}
      {run && ['running', 'complete', 'error'].includes(phase) && (
        <Text>
          {watchedRun?.status === 'completed'
            ? 'View details on GitHub'
            : 'View progress on GitHub'}
          : {run.url}
        </Text>
      )}
      {iosRun && phase !== 'dashboard' && <Text>iOS build on GitHub: {iosRun.url}</Text>}
      {phase === 'complete' && (
        <Box flexDirection="column">
          <Rule />
          <Hint>
            {retryRunId ? 'R retries failed steps · ' : ''}Enter returns to dashboard · Q quits
          </Hint>
        </Box>
      )}
      {phase === 'error' && (
        <Box flexDirection="column">
          <Text color="red">{error}</Text>
          <Hint>
            {retryRunId ? 'R retries failed steps · ' : ''}Enter returns to dashboard · Q quits
          </Hint>
        </Box>
      )}
    </Box>
  )
}

export async function runReleaseCli(options: ReleaseCliOptions = {}): Promise<ReleaseCliResult> {
  let result: ReleaseCliResult = { kind: 'exit' }
  const instance = render(<App {...options} finish={(next) => (result = next)} />)
  await instance.waitUntilExit()
  instance.clear()
  instance.unmount()
  return result
}

if (import.meta.main) await runReleaseCli()
