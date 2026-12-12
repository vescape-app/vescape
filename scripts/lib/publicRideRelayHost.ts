import { resolve } from 'path'
import { E2E_ACCOUNTS } from './publicRideAccounts.ts'
import { e2eServerApp, serveUntilSignal } from './e2eServerHost.ts'

const root = resolve(process.env.PUBLIC_RIDE_SERVER_DIR ?? '../vescape-server')
const { app, source, accountOf } = await e2eServerApp(root, E2E_ACCOUNTS)
const { groupRideRelay } = await source('src/groupRide/relay.ts')
const { MemoryStore } = await source('src/groupRide/store.ts')
const { discardedRideHistory, discardedRideStore } = await source('src/groupRide/testing.ts')

app.use(
  groupRideRelay({
    store: new MemoryStore(),
    history: discardedRideHistory,
    rideStore: discardedRideStore,
    resolveAccount: async (request: Request) => accountOf(request)?.id ?? null,
    findNick: async (id: string) => E2E_ACCOUNTS.find((account) => account.id === id)?.nick ?? null,
    findFriends: async () => new Set<string>(),
  }),
)
serveUntilSignal(app, Number(process.env.PUBLIC_RIDE_PORT), 'Public Ride relay')
