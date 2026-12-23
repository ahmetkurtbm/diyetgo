/** Testlerde bir cihaz: web'in çevrimdışı deposu, kendi IndexedDB'si ve kesilebilen internet bağlantısıyla. */
/// <reference lib="dom" />
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import type { AddressInfo } from 'node:net'
import type { Repositories } from '../../../web/src/data/repositories'
import { createSyncedRepositories } from '../../../web/src/data/sync/repositories'
import { IDENTITY_HEADER } from '../identity'
import { app } from './session'

const server = app.listen(0, '127.0.0.1')

export const closeServer = () => new Promise((resolve) => server.close(resolve))

export type Device = Awaited<ReturnType<typeof createDevice>>

export async function createDevice(identity: string, { indexedDB = new IDBFactory(), now }: { indexedDB?: InstanceType<typeof IDBFactory>; now?: () => Date } = {}) {
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve))
  const network = { online: true, identity, loseResponses: false }
  const events: string[] = []
  const repos: Repositories = createSyncedRepositories({
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`,
    // Canlıda gate'in eklediği kimlik başlığı burada elle eklenir.
    fetch: async (input, init) => {
      if (!network.online) throw new TypeError('fetch failed')
      const response = await fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), [IDENTITY_HEADER]: network.identity } })
      if (network.loseResponses && init?.method === 'POST') throw new TypeError('connection lost')
      return response
    },
    indexedDB,
    channel: null,
    automatic: false,
    now,
    reload: () => events.push('reload'),
    onUnauthorized: () => events.push('login'),
  })
  return {
    repos,
    network,
    events,
    indexedDB,
    sync: repos.sync!,
    open: () => repos.account!.open(),
    /** Kullanıcıya görünen bütün kayıtlar; iki cihazı karşılaştırmak için. */
    async contents() {
      const [clients, foods, mealTypes, plans, appointments, ingredients] = await Promise.all([
        repos.clients.list({ includeArchived: true }),
        repos.foods.list({ includeArchived: true }),
        repos.mealTypes.list({ includeArchived: true }),
        repos.mealPlans.list({ includeArchived: true }),
        repos.appointments.list(),
        repos.foods.listIngredients(),
      ])
      const byId = <T extends { id: string }>(rows: T[]) => rows.toSorted((a, b) => a.id.localeCompare(b.id))
      const perClient = await Promise.all(
        byId(clients).map(async ({ id }) => ({
          measurements: byId(await repos.measurements.listByClient(id)),
          goals: byId(await repos.goals.listByClient(id)),
          medications: byId(await repos.medications.listByClient(id)),
          conditions: byId(await repos.conditions.listByClient(id)),
          recommendations: byId(await repos.recommendations.listByClient(id)),
        })),
      )
      const details = await Promise.all(byId(plans).map(({ id }) => repos.mealPlans.get(id)))
      return {
        clients: byId(clients),
        foods: byId(foods),
        mealTypes: byId(mealTypes),
        appointments: byId(appointments),
        ingredients: byId(ingredients),
        perClient,
        plans: details.map(({ plan, meals, items }) => ({ plan, meals: byId(meals), items: byId(items) })),
      }
    },
  }
}
