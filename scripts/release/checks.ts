import { acquireE2eLock } from '../lib/e2eLock.ts'
import { pickAvd } from '../lib/avds.ts'
import { chooseSimulator, listSimulators } from '../lib/iosCapture.ts'
import { checklistPrompt, selectPrompt } from '../release-notes/prompt'

export const RELEASE_CHECKS = [
  {
    id: 'storage',
    label: 'Storage tests',
    trailer: 'Storage-Contracts',
    unchecked: 'skipped',
  },
  {
    id: 'server-contracts',
    label: 'Server sync contracts',
    trailer: 'Server-Contracts',
    unchecked: 'skipped',
  },
  {
    id: 'android-e2e',
    label: 'Android E2E (emulator)',
    trailer: 'Android-E2E',
    unchecked: 'skipped',
  },
  { id: 'ios-e2e', label: 'iOS E2E (simulator)', trailer: 'iOS-E2E', unchecked: 'skipped' },
] as const

export type ReleaseCheckId = (typeof RELEASE_CHECKS)[number]['id']

export interface ReleaseCheckRun {
  id: ReleaseCheckId
  command: readonly string[]
}

export async function selectReleaseChecks(): Promise<ReleaseCheckRun[]> {
  const selected = await checklistPrompt(
    'Checks before release',
    RELEASE_CHECKS.map(({ id, label, unchecked }) => ({ value: id, label, unchecked })),
  )
  const runs: ReleaseCheckRun[] = []
  for (const id of selected) runs.push({ id, command: await checkCommand(id) })
  return runs
}

async function checkCommand(id: ReleaseCheckId): Promise<string[]> {
  if (id === 'storage') return ['bun', 'run', 'test:persistence']
  if (id === 'server-contracts') return ['bun', 'run', 'scripts/release/checkServerContracts.ts']
  const [platform, device] =
    id === 'android-e2e'
      ? ['android', (await pickAvd(false, null)).name]
      : ['ios', (await chooseSimulator(await listSimulators())).udid]
  return ['bun', 'run', 'e2e:smoke', '--platform', platform, '--device', device]
}

interface ReleaseCheckDependencies {
  run(command: readonly string[]): Promise<number>
  afterFailure(label: string): Promise<'retry' | 'skip' | 'stop'>
  log(message: string): void
}

const dependencies: ReleaseCheckDependencies = {
  run: async (command) => {
    const awake = process.platform === 'darwin' ? ['caffeinate', '-i'] : []
    return Bun.spawn([...awake, ...command], {
      cwd: `${import.meta.dir}/../..`,
      env: { ...process.env, EXPO_PUBLIC_VESCAPE_APP_VARIANT: 'production' },
      stdio: ['inherit', 'inherit', 'inherit'],
    }).exited
  },
  afterFailure: async (label) => {
    try {
      return await selectPrompt(`${label} failed`, [
        { value: 'stop', label: 'Stop the release' },
        { value: 'retry', label: 'Run it again' },
        { value: 'skip', label: 'Skip this check and continue' },
      ] as const)
    } catch (error) {
      if (error instanceof Error && error.message === 'Selection cancelled') return 'stop'
      throw error
    }
  },
  log: console.log,
}

export async function runReleaseChecks(
  runs: readonly ReleaseCheckRun[],
  deps: ReleaseCheckDependencies = dependencies,
): Promise<ReleaseCheckId[]> {
  if (runs.length === 0) return []
  const passed: ReleaseCheckId[] = []
  const unlock = acquireE2eLock()
  try {
    for (const { id, command } of runs) {
      const { label } = RELEASE_CHECKS.find((check) => check.id === id)!
      const startedAtMs = Date.now()
      deps.log(`\n=== ${label} ===`)
      let skipped = false
      while ((await deps.run(command)) !== 0) {
        const choice = await deps.afterFailure(label)
        if (choice === 'stop') {
          throw new Error(
            `${label} failed. Nothing was committed or pushed. Commit a fix, then prepare the same version again to resume.`,
          )
        }
        if (choice === 'skip') {
          skipped = true
          deps.log(`⚠ ${label} skipped`)
          break
        }
      }
      if (!skipped) {
        passed.push(id)
        deps.log(`✓ ${label} passed in ${Math.ceil((Date.now() - startedAtMs) / 60_000)}m`)
      }
    }
    return passed
  } finally {
    unlock()
  }
}

export function releaseCheckTrailers(
  passed: readonly ReleaseCheckId[],
  sourceTree: string,
): string {
  return RELEASE_CHECKS.map(({ id, trailer }) => {
    if (passed.includes(id)) return `${trailer}: passed ${sourceTree}`
    return `${trailer}: ${id === 'storage' ? `skipped ${sourceTree}` : 'skipped'}`
  }).join('\n')
}
