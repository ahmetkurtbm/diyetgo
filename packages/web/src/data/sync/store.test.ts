/** Aynı hesabın iki sekmesi: ortak IndexedDB, sekmeler arası mesajlar ve gönderim sırasındaki değişiklikler. */
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import type { Client, ClientInput } from '@diyetgo/shared'
import { createLocalRepositories } from '../local/repositories'
import { openDeviceDatabase, type DeviceDatabase } from './database'
import { openSyncedStore, type SyncedStore } from './store'

const info = { id: 'hesap', name: 'Ayşe', email: 'ayse@example.com', canSignOut: true, plan: null, termsVersion: null }
const person = (firstName: string): ClientInput => ({ firstName, lastName: 'D', birthDate: null, sex: null, email: null, phone: null, notes: null })
const names = (store: SyncedStore) => store.read().clients.map((c) => c.firstName).sort()

let database: DeviceDatabase
beforeEach(async () => {
  database = await openDeviceDatabase(new IDBFactory())
  await database.signIn(info)
})

describe('cihazdaki depo', () => {
  it('iki sekmenin değişiklikleri birbirini ezmez', async () => {
    const tabs: SyncedStore[] = []
    for (const other of [1, 0]) tabs.push(await openSyncedStore(database, info.id, { send: (message) => tabs[other]!.apply(message) }))
    const [one, two] = tabs.map((store) => createLocalRepositories(store))
    await Promise.all([one!.clients.create(person('Bir')), two!.clients.create(person('İki'))])
    expect(names(tabs[0]!)).toEqual(['Bir', 'İki'])
    expect(names(tabs[1]!)).toEqual(['Bir', 'İki'])
    expect(names(await openSyncedStore(database, info.id))).toEqual(['Bir', 'İki'])
    expect(tabs[1]!.pending()).toHaveLength(2)
  })

  it('gönderim sürerken yeniden değişen kayıt eski hâline dönmez ve yeniden gönderilir', async () => {
    const store = await openSyncedStore(database, info.id)
    const { clients } = createLocalRepositories(store)
    const created = await clients.create(person('Gönderilen'))
    const sent = store.pending().map(({ key, mark }) => ({ key, mark }))
    await clients.update(created.id, person('Sonradan'))
    await store.receive({ put: [['clients', created as Client]], remove: [] }, sent, 1, false)
    for (const current of [store, await openSyncedStore(database, info.id)]) {
      expect(names(current)).toEqual(['Sonradan'])
      expect(current.pending()).toHaveLength(1)
      expect(current.cursor()).toBe(1)
    }
  })

  it('planla birlikte silinen öğünler ayrıca gönderilmez', async () => {
    const store = await openSyncedStore(database, info.id)
    const repos = createLocalRepositories(store)
    const c = await repos.clients.create(person('Kişi'))
    const type = await repos.mealTypes.create({ name: 'Kahvaltı', sortOrder: 1 })
    const plan = await repos.mealPlans.create({ clientId: c.id, title: 'P', startDate: '2031-05-01', endDate: null, notes: null, kind: 'daily', weeklyQuotas: [] })
    await repos.mealPlans.addMeal({ mealPlanId: plan.id, dayNumber: 1, mealTypeId: type.id, time: null, notes: null })
    await repos.mealPlans.remove(plan.id)
    expect(store.pending().filter((p) => !p.row).map((p) => p.key[0])).toEqual(['mealPlans'])
    expect(store.pending()).toHaveLength(3)
  })

  it('cihaza yazılamayan değişiklik ekranda da kalmaz', async () => {
    const store = await openSyncedStore(database, info.id)
    const { clients } = createLocalRepositories(store)
    await database.forget(info.id)
    await expect(clients.create(person('Yazılamayan'))).rejects.toMatchObject({ code: 'storage' })
    expect(names(store)).toEqual([])
  })
})
