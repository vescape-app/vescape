import { resolve } from 'path'
import { E2E_ACCOUNTS } from './publicRideAccounts.ts'
import { e2eServerApp, serveUntilSignal } from './e2eServerHost.ts'

const root = resolve(process.env.PUBLIC_RIDE_SERVER_DIR ?? '../vescape-server')
const { app, source, accountOf } = await e2eServerApp(root, E2E_ACCOUNTS)
const { rideTogetherRelay } = await source('src/rideTogether/relay.ts')
const { MemoryStore } = await source('src/rideTogether/store.ts')
const { discardedRideHistory, discardedRideStore } = await source('src/rideTogether/testing.ts')

app.use(
  rideTogetherRelay({
    store: new MemoryStore(),
    history: discardedRideHistory,
    rideStore: discardedRideStore,
    resolveAccount: async (request: Request) => accountOf(request)?.id ?? null,
    findNick: async (id: string) => E2E_ACCOUNTS.find((account) => account.id === id)?.nick ?? null,
    listFriendIds: async () => new Set<string>(),
  }),
)
serveUntilSignal(app, Number(process.env.PUBLIC_RIDE_PORT), 'Public Ride relay')
