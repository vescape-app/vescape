import { resolve } from 'path'
import { pathToFileURL } from 'url'
import type { E2eAccount } from './publicRideAccounts.ts'

export async function e2eServerApp(root: string, accounts: readonly E2eAccount[]) {
  const source = (path: string) => import(pathToFileURL(resolve(root, path)).href)
  const { Elysia } = await import(Bun.resolveSync('elysia', root))
  const { bearerToken } = await source('src/auth/gate.ts')
  const { appStatusRoutes } = await source('src/appStatus/routes.ts')
  const { enforceOnlineCapability } = await source('src/appStatus/gate.ts')
  const { appStatusConfig } = await source('src/appStatus/config.ts')

  const workingTreePolicy = {
    ...appStatusConfig,
    version: { ...appStatusConfig.version, syncBlock: null },
  }

  const accountOf = (request: Request) => {
    const token = bearerToken(request)
    return accounts.find((account) => account.token === token) ?? null
  }
  const authed =
    (body: (account: E2eAccount) => unknown) =>
    ({ request }: { request: Request }) => {
      const account = accountOf(request)
      return account ? Response.json(body(account)) : new Response('Unauthorized', { status: 401 })
    }

  const app = new Elysia()
    .onBeforeHandle(({ request }: { request: Request }) =>
      enforceOnlineCapability(request, workingTreePolicy),
    )
    .get('/health', () => 'ok')
    .use(appStatusRoutes())
    .get(
      '/api/account',
      authed((account) => ({ id: account.id, createdAt: new Date(0).toISOString() })),
    )
    .get(
      '/api/rider-profile',
      authed((account) => ({
        profile: { accountId: account.id, nick: account.nick, nationality: null },
      })),
    )
    .get(
      '/api/friends',
      authed(() => ({ friends: [], incoming: [], outgoing: [] })),
    )
    .put('/api/rider-stats/:month', ({ request }: { request: Request }) =>
      accountOf(request)
        ? new Response(null, { status: 204 })
        : new Response(null, { status: 401 }),
    )
  return { app, source, accountOf }
}

export function serveUntilSignal(
  app: Awaited<ReturnType<typeof e2eServerApp>>['app'],
  port: number,
  label: string,
  onStop: () => Promise<void> = async () => {},
) {
  app.listen({ hostname: '127.0.0.1', port })
  console.log(`${label} listening on ${app.server.port}`)
  const stop = async () => {
    await app.stop(true)
    await onStop()
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())
}
