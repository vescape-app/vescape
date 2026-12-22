import { readFileSync } from 'fs'
import { maestroDebugDir, maestroLimits, runMaestro, type MaestroLimits } from './maestroRun.ts'

export function completedSmokeCommands(value: unknown, expected: number): boolean {
  if (!Array.isArray(value)) return false
  const commands = value.filter(
    (entry) => entry.metadata?.depth === 0 && entry.command?.runFlowCommand,
  )
  return (
    commands.length === expected && commands.every((entry) => entry.metadata.status === 'COMPLETED')
  )
}

export async function runSmokeMaestro(
  command: string[],
  flow: string,
  limits?: MaestroLimits,
): Promise<void> {
  const expected = JSON.parse(readFileSync(flow, 'utf8').split('\n---\n')[1]).length
  const debug = maestroDebugDir('smoke')
  await runMaestro(
    [...command.slice(0, -1), '--debug-output', debug, command.at(-1)!],
    debug,
    limits ?? maestroLimits(expected - 1),
    (path) => {
      try {
        return completedSmokeCommands(JSON.parse(readFileSync(path, 'utf8')), expected)
      } catch (error) {
        if (error instanceof SyntaxError) return false
        throw error
      }
    },
  )
}
