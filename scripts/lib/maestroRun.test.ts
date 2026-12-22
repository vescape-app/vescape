import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { runMaestro } from './maestroRun.ts'

let root: string
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maestro-run-'))
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const child = (body: string) => {
  const script = join(root, 'child.ts')
  writeFileSync(script, `import { appendFileSync, writeFileSync } from 'fs'\n${body}`)
  return [process.execPath, script]
}
const log = () => JSON.stringify(join(root, 'maestro.log'))

test('a silent Maestro is stopped, while one that keeps logging past the stall limit finishes', async () => {
  const limits = { stallMs: 700, deadlineMs: 10_000, shutdownGraceMs: 10 }
  const startedAtMs = Date.now()
  await expect(
    runMaestro(child(`writeFileSync(${log()}, 'x'); setInterval(() => {}, 1000)`), root, limits),
  ).rejects.toThrow('Command failed')
  expect(Date.now() - startedAtMs).toBeLessThan(5000)

  const finished = join(root, 'finished')
  await runMaestro(
    child(`
      setInterval(() => appendFileSync(${log()}, 'x'), 100)
      setTimeout(() => { writeFileSync(${JSON.stringify(finished)}, ''); process.exit(0) }, 1800)
    `),
    root,
    limits,
  )
  expect(existsSync(finished)).toBe(true)
}, 15_000)

test('a run that never ends is stopped at its deadline even while it logs', async () => {
  await expect(
    runMaestro(child(`setInterval(() => appendFileSync(${log()}, 'x'), 50)`), root, {
      stallMs: 1000,
      deadlineMs: 1500,
      shutdownGraceMs: 10,
    }),
  ).rejects.toThrow('Command failed')
}, 15_000)
