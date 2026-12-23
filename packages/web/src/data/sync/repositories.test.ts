/** Abonelik süresi bitince cihaza yazılamaz; kayıtlar okunur. */
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import type { ClientInput, Plan } from '@diyetgo/shared'
import { createSyncedRepositories } from './repositories'

const person = (firstName: string): ClientInput => ({ firstName, lastName: 'D', birthDate: null, sex: null, email: null, phone: null, notes: null })
const plan: Plan = { status: 'trial', endsAt: '2031-05-10T09:00:00.000Z', monthlyPriceTry: 500 }

describe('süresi biten hesap', () => {
  it('yazamaz ama okur; çevrimdışı açılışta da geçerlidir', async () => {
    let time = new Date('2031-05-01T09:00:00.000Z')
    let online = true
    const indexedDB = new IDBFactory()
    const answer = (body: object) => new Response(JSON.stringify(body))
    const open = async () => {
      const repos = createSyncedRepositories({
        indexedDB,
        channel: null,
        automatic: false,
        now: () => time,
        fetch: async (input) => {
          if (!online) throw new TypeError('fetch failed')
          if (String(input).endsWith('/me')) return answer({ id: 'hesap', name: 'Ayşe', email: 'ayse@example.com', canSignOut: true, plan })
          return answer({ revision: 0, reset: false, records: [], removed: [], next: null })
        },
      })
      return { repos, account: await repos.account!.open() }
    }

    const { repos } = await open()
    await repos.clients.create(person('Önce'))
    time = new Date('2031-05-11T09:00:00.000Z')
    await expect(repos.clients.create(person('Sonra'))).rejects.toMatchObject({ code: 'restricted' })

    online = false
    const reopened = await open()
    expect(reopened.account.plan).toEqual(plan)
    expect((await reopened.repos.clients.list()).map((c) => c.firstName)).toEqual(['Önce'])
    await expect(reopened.repos.clients.create(person('Sonra'))).rejects.toMatchObject({ code: 'restricted' })
    expect(reopened.repos.sync!.status().pending).toBe(1)
  })
})
