import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  checkServerContracts,
  syncServerContracts,
  verifyServerRepoReady,
  type ServerCommandResult,
} from './serverContracts'

const tempDirs: string[] = []

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function makeWorkspace() {
  const root = await mkdtemp(join(tmpdir(), 'vescape-server-contracts-test-'))
  tempDirs.push(root)
  const appRoot = join(root, 'vescape')
  const serverRoot = join(root, 'vescape-server')
  await mkdir(join(appRoot, 'modules/vescape-core/shared'), { recursive: true })
  await mkdir(join(serverRoot, 'src/sync/fixtures/apps'), { recursive: true })
  await writeFile(join(appRoot, 'package.json'), JSON.stringify({ version: '0.106.0' }))
  await writeFile(
    join(appRoot, 'modules/vescape-core/shared/sync-batch-contract.json'),
    '{"boards":[]}\n',
  )
  await writeFile(
    join(appRoot, 'modules/vescape-core/shared/sync-pull-contract.json'),
    '{"fast":{"tier":"fast","rows":{}}}\n',
  )
  return { appRoot, serverRoot }
}

function ok(stdout = ''): ServerCommandResult {
  return { exitCode: 0, stdout, stderr: '' }
}

function fail(stderr = 'failed'): ServerCommandResult {
  return { exitCode: 1, stdout: '', stderr }
}

describe('verifyServerRepoReady', () => {
  test('requires vescape-server to be on dev', async () => {
    const { serverRoot } = await makeWorkspace()
    await expect(
      verifyServerRepoReady(serverRoot, async (_cmd, args) => {
        if (args[0] === 'branch') return ok('feature-x')
        return ok()
      }),
    ).rejects.toThrow('vescape-server must be on dev, currently feature-x')
  })

  test('requires a clean working tree', async () => {
    const { serverRoot } = await makeWorkspace()
    await expect(
      verifyServerRepoReady(serverRoot, async (_cmd, args) => {
        if (args[0] === 'branch') return ok('dev')
        if (args[0] === 'status') return ok(' M src/main.ts')
        return ok()
      }),
    ).rejects.toThrow('Commit or stash changes in vescape-server')
  })

  test('requires origin/dev to be pulled without checking origin/main', async () => {
    const { serverRoot } = await makeWorkspace()
    const gitCalls: string[] = []
    await expect(
      verifyServerRepoReady(serverRoot, async (_cmd, args) => {
        gitCalls.push(args.join(' '))
        if (args[0] === 'branch') return ok('dev')
        if (args[0] === 'status') return ok('')
        if (args[0] === 'rev-parse') return ok('abc123')
        if (args[0] === 'merge-base') return fail()
        return ok()
      }),
    ).rejects.toThrow('vescape-server has unpulled commits on origin/dev')
    expect(gitCalls).toContain('fetch origin dev')
    expect(gitCalls.some((call) => call.includes('main'))).toBe(false)
  })
})

describe('checkServerContracts', () => {
  test('writes candidate fixtures temporarily, runs the server test, and cleans up', async () => {
    const { appRoot, serverRoot } = await makeWorkspace()
    let sawTempFixtureDuringTest = false
    const fixtureDir = join(serverRoot, 'src/sync/fixtures/apps/0.106.0')

    await checkServerContracts({
      appRoot,
      serverRoot,
      run: async (cmd, args) => {
        if (cmd === 'git' && args[0] === 'branch') return ok('dev')
        if (cmd === 'git' && args[0] === 'status') return ok('')
        if (cmd === 'git' && args[0] === 'rev-parse') return ok('abc123')
        if (cmd === 'bun' && args[0] === 'test') {
          sawTempFixtureDuringTest =
            existsSync(join(fixtureDir, 'sync-batch-contract.json')) &&
            existsSync(join(fixtureDir, 'sync-pull-contract.json'))
          return ok()
        }
        return ok()
      },
    })

    expect(sawTempFixtureDuringTest).toBe(true)
    expect(existsSync(fixtureDir)).toBe(false)
  })

  test('cleans up temporary fixtures when the server contract test fails', async () => {
    const { appRoot, serverRoot } = await makeWorkspace()
    const fixtureDir = join(serverRoot, 'src/sync/fixtures/apps/0.106.0')

    await expect(
      checkServerContracts({
        appRoot,
        serverRoot,
        run: async (cmd, args) => {
          if (cmd === 'git' && args[0] === 'branch') return ok('dev')
          if (cmd === 'git' && args[0] === 'status') return ok('')
          if (cmd === 'git' && args[0] === 'rev-parse') return ok('abc123')
          if (cmd === 'bun' && args[0] === 'test') return fail('mismatch')
          return ok()
        },
      }),
    ).rejects.toThrow('vescape-server rejected sync contracts for v0.106.0')

    expect(existsSync(fixtureDir)).toBe(false)
  })

  test('keeps existing matching fixtures untouched', async () => {
    const { appRoot, serverRoot } = await makeWorkspace()
    const fixtureDir = join(serverRoot, 'src/sync/fixtures/apps/0.106.0')
    await mkdir(fixtureDir, { recursive: true })
    await writeFile(join(fixtureDir, 'sync-batch-contract.json'), '{"boards":[]}\n')
    await writeFile(
      join(fixtureDir, 'sync-pull-contract.json'),
      '{"fast":{"tier":"fast","rows":{}}}\n',
    )

    await checkServerContracts({
      appRoot,
      serverRoot,
      run: async (cmd, args) => {
        if (cmd === 'git' && args[0] === 'branch') return ok('dev')
        if (cmd === 'git' && args[0] === 'status') return ok('')
        if (cmd === 'git' && args[0] === 'rev-parse') return ok('abc123')
        return ok()
      },
    })

    expect(await readFile(join(fixtureDir, 'sync-batch-contract.json'), 'utf8')).toBe(
      '{"boards":[]}\n',
    )
  })
})

describe('syncServerContracts', () => {
  test('skips syncing when the release commit carries Server-Contracts: skipped', async () => {
    const { appRoot, serverRoot } = await makeWorkspace()
    const calls: string[] = []

    const result = await syncServerContracts(
      { marketingVersion: '0.106.0', sourceSha: 'deadbeef' },
      {
        appRoot,
        serverRoot,
        run: async (cmd, args) => {
          calls.push(`${cmd} ${args.join(' ')}`)
          if (args[0] === 'log') return ok('skipped')
          return ok()
        },
      },
    )

    expect(result).toBe('skipped')
    expect(calls).toHaveLength(1)
  })

  test('does not touch vescape-server when the exact contracts are already committed', async () => {
    const { appRoot, serverRoot } = await makeWorkspace()
    const fixtureDir = join(serverRoot, 'src/sync/fixtures/apps/0.106.0')
    await mkdir(fixtureDir, { recursive: true })
    await writeFile(join(fixtureDir, 'sync-batch-contract.json'), '{"boards":[]}\n')
    await writeFile(
      join(fixtureDir, 'sync-pull-contract.json'),
      '{"fast":{"tier":"fast","rows":{}}}\n',
    )
    const serverCalls: string[] = []

    const result = await syncServerContracts(
      { marketingVersion: '0.106.0', sourceSha: 'deadbeef' },
      {
        appRoot,
        serverRoot,
        run: async (cmd, args, options) => {
          if (options.cwd === serverRoot) serverCalls.push(`${cmd} ${args.join(' ')}`)
          if (args[0] === 'log') return ok('passed tree123')
          if (args[0] === 'show' && args[1]?.endsWith('sync-batch-contract.json')) {
            return ok('{"boards":[]}')
          }
          if (args[0] === 'show' && args[1]?.endsWith('sync-pull-contract.json')) {
            return ok('{"fast":{"tier":"fast","rows":{}}}')
          }
          return ok()
        },
      },
    )

    expect(result).toBe('existing')
    expect(serverCalls).toEqual([])
  })

  test('syncs, tests, commits, and pushes contracts to vescape-server dev', async () => {
    const { appRoot, serverRoot } = await makeWorkspace()
    const serverCalls: string[] = []
    let statusCalls = 0

    const result = await syncServerContracts(
      { marketingVersion: '0.106.0', sourceSha: 'deadbeef' },
      {
        appRoot,
        serverRoot,
        run: async (cmd, args, options) => {
          if (options.cwd === serverRoot) serverCalls.push(`${cmd} ${args.join(' ')}`)
          if (args[0] === 'log') return ok('passed tree123')
          if (args[0] === 'show' && args[1]?.endsWith('sync-batch-contract.json')) {
            return ok('{"boards":[]}')
          }
          if (args[0] === 'show' && args[1]?.endsWith('sync-pull-contract.json')) {
            return ok('{"fast":{"tier":"fast","rows":{}}}')
          }
          if (args[0] === 'branch') return ok('dev')
          if (args[0] === 'status') {
            statusCalls += 1
            return statusCalls === 1 ? ok('') : ok('?? src/sync/fixtures/apps/0.106.0/')
          }
          if (args[0] === 'rev-parse') return ok('abc123')
          return ok()
        },
      },
    )

    expect(result).toBe('updated')
    expect(serverCalls).toContain('bun run app-contracts')
    expect(serverCalls).toContain('bun test src/sync/releasedApps.test.ts')
    expect(serverCalls).toContain('git add src/sync/fixtures/apps')
    expect(serverCalls).toContain('git commit -m Add sync contracts for app 0.106.0')
    expect(serverCalls).toContain('git push origin dev')
  })

  test('reverts server fixtures and pauses release if contract tests fail', async () => {
    const { appRoot, serverRoot } = await makeWorkspace()
    const serverCalls: string[] = []

    await expect(
      syncServerContracts(
        { marketingVersion: '0.106.0', sourceSha: 'deadbeef' },
        {
          appRoot,
          serverRoot,
          run: async (cmd, args, options) => {
            if (options.cwd === serverRoot) serverCalls.push(`${cmd} ${args.join(' ')}`)
            if (args[0] === 'log') return ok('')
            if (args[0] === 'show') return ok('{}')
            if (args[0] === 'branch') return ok('dev')
            if (args[0] === 'status') return ok('')
            if (args[0] === 'rev-parse') return ok('abc123')
            if (cmd === 'bun' && args[0] === 'test') return fail('contract failed')
            return ok()
          },
        },
      ),
    ).rejects.toThrow('vescape-server rejected sync contracts for v0.106.0')

    expect(serverCalls).toContain('git checkout -- src/sync/fixtures/apps')
    expect(serverCalls).toContain('git clean -fd -- src/sync/fixtures/apps')
    expect(serverCalls).not.toContain('git push origin dev')
  })
})
