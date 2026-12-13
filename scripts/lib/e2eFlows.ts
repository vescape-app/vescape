import { readdirSync } from 'fs'
import { basename, join } from 'path'

const ROOT = join(import.meta.dir, '../..')
const FLOWS_ROOT = join(ROOT, 'e2e', 'flows')

export type PhoneSuite = 'phone' | 'ui'
export type FlowSuite = PhoneSuite | 'smoke'

const PHONE_FLOW_ORDER = [
  'setup-board',
  'connect-board',
  'edit-board-drawers',
  'history',
  'privacy-zones',
]

export function parsePhoneSuite(value: string | undefined): PhoneSuite {
  if (value === 'phone' || value === 'ui') return value
  throw new Error(`Unknown suite "${value ?? ''}". Choose phone or ui`)
}

export function flowSuiteDir(suite: FlowSuite): string {
  if (suite === 'smoke') return join(FLOWS_ROOT, 'smoke')
  if (suite === 'ui') return join(FLOWS_ROOT, 'ui')
  return FLOWS_ROOT
}

export function listSuiteFlows(suite: FlowSuite): string[] {
  const found = readdirSync(flowSuiteDir(suite))
    .filter((file) => file.endsWith('.yaml') && !file.startsWith('_'))
    .map((file) => basename(file, '.yaml'))
    .sort()
  if (suite !== 'phone') return found
  const rank = (name: string) => {
    const index = PHONE_FLOW_ORDER.indexOf(name)
    return index === -1 ? PHONE_FLOW_ORDER.length : index
  }
  return found.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
}

export function resolvePhoneFlow(
  flow: string,
  suite: PhoneSuite,
  suiteExplicit: boolean,
): { suite: PhoneSuite; path: string } {
  const normalized = flow.replace(/\.yaml$/, '')
  const direct = listSuiteFlows(suite)
  if (direct.includes(normalized)) {
    return { suite, path: join(flowSuiteDir(suite), `${normalized}.yaml`) }
  }
  if (!suiteExplicit && suite === 'phone') {
    const uiFlows = listSuiteFlows('ui')
    if (uiFlows.includes(normalized)) {
      return { suite: 'ui', path: join(flowSuiteDir('ui'), `${normalized}.yaml`) }
    }
    throw new Error(
      `Unknown flow "${normalized}". Available: ${[...direct, ...uiFlows].join(', ')}`,
    )
  }
  throw new Error(`Unknown ${suite} flow "${normalized}". Available: ${direct.join(', ')}`)
}
