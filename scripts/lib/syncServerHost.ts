import { e2eServerApp, serveUntilSignal } from './e2eServerHost.ts'
import { SYNC_ACCOUNTS } from './syncE2eAccounts.ts'
import { syncE2eDatabaseUrl, syncE2eServerRoot } from './syncE2e.ts'

const root = syncE2eServerRoot()
const db = new Bun.SQL(syncE2eDatabaseUrl(process.env.SYNC_E2E_DATABASE_URL))
const { app, source, accountOf } = await e2eServerApp(root, SYNC_ACCOUNTS)
const { migrate } = await source('src/db/migrate.ts')
const { postgresSync } = await source('src/sync/queries.ts')
const { syncRoutes } = await source('src/sync/routes.ts')
const { unauthorized } = await source('src/auth/gate.ts')

await db`DROP SCHEMA public CASCADE`
await db`CREATE SCHEMA public`
const applied: string[] = await migrate(db)
console.log(`Sync E2E database migrated: ${applied.join(', ')}`)
for (const account of SYNC_ACCOUNTS)
  await db`INSERT INTO accounts (id, clerk_user_id) VALUES (${account.id}, ${`e2e:${account.nick}`})`

app.use(
  syncRoutes({
    resolveAccount: async (request: Request) => {
      const account = accountOf(request)
      return account ? { id: account.id } : unauthorized()
    },
    syncStore: postgresSync(db),
  }),
)
serveUntilSignal(app, Number(process.env.SYNC_E2E_PORT), 'Sync E2E server', () => db.close())
