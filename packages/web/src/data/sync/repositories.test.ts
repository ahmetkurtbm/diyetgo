/** Abonelik süresi, veriyi indirme, kalıcı silme, hazır besinler ve şart onayı: sahte sunucuyla. */
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import type { ClientInput, Plan } from '@diyetgo/shared'
import { parseBackup } from '@diyetgo/shared/backup'
import { createSyncedRepositories } from './repositories'

const person = (firstName: string): ClientInput => ({ firstName, lastName: 'D', birthDate: null, sex: null, email: null, phone: null, notes: null })
const plan: Plan = { status: 'trial', endsAt: '2031-05-10T09:00:00.000Z', package: null }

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

/** Gönderileni kabul eden, kendisi kayıt üretmeyen sunucu; istekler `calls`'a yazılır. */
async function account(options: { indexedDB?: IDBFactory; plan?: Plan | null } = {}) {
  const server = { online: true, syncFails: false, calls: [] as string[], deleted: 204 }
  const indexedDB = options.indexedDB ?? new IDBFactory()
  const repos = createSyncedRepositories({
    indexedDB,
    channel: null,
    automatic: false,
    fetch: async (input, init) => {
      if (!server.online) throw new TypeError('fetch failed')
      const path = String(input).replace('/api', '')
      server.calls.push(`${init?.method} ${path}`)
      const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
      if (path === '/me') return answer({ id: 'hesap', name: 'Ayşe', email: 'ayse@example.com', canSignOut: true, plan: options.plan ?? null, termsVersion: null })
      if (path === '/terms') return new Response(null, { status: 204 })
      if (path === '/foods/starter') return answer({ added: 3, existing: 1 })
      if (path.startsWith('/clients/')) return server.deleted === 204 ? new Response(null, { status: 204 }) : answer({ error: { code: 'not_found', message: 'Danışan bulunamadı.' } }, 404)
      if (server.syncFails) return answer({ error: { message: 'Bakımdayız' } }, 503)
      return answer({ revision: 1, reset: false, records: [], removed: [], next: null })
    },
  })
  const info = await repos.account!.open()
  return { repos, server, info, indexedDB }
}

async function withRecords(repos: Awaited<ReturnType<typeof account>>['repos']) {
  const client = await repos.clients.create(person('Silinecek'))
  const other = await repos.clients.create(person('Kalacak'))
  await repos.measurements.create({ clientId: client.id, measuredOn: '2031-05-01', weightKg: 70, heightCm: null, waistCm: null, hipCm: null, thighCm: null, bodyFatPct: null, notes: null })
  await repos.recommendations.create({ clientId: client.id, givenOn: '2031-05-01', text: 'Öneri' })
  return { client, other }
}

const names = async (repos: Awaited<ReturnType<typeof account>>['repos']) => (await repos.clients.list()).map((c) => c.firstName).sort()

describe('verileri indirme', () => {
  it('cihazdaki bütün kayıtları yedek olarak verir; çevrimdışı da çalışır', async () => {
    const { repos, server } = await account()
    await withRecords(repos)
    server.online = false
    const parsed = parseBackup(await repos.account!.exportBackup(), '2031-05-01')
    if (!parsed.ok) throw new Error(parsed.message)
    expect(parsed.envelope.data.clients).toHaveLength(2)
    expect(parsed.envelope.data.measurements).toHaveLength(1)
    expect(parsed.envelope.data.clientRecommendations).toHaveLength(1)
  })
})

describe('danışanı kalıcı silme', () => {
  it('önce eşitler, sonra siler ve cihazdan kaldırır', async () => {
    const { repos, server } = await account()
    const { client } = await withRecords(repos)
    server.calls.length = 0
    await repos.clients.erase(client.id)
    expect(server.calls).toEqual(['POST /sync', `DELETE /clients/${client.id}`, 'POST /sync'])
    expect(await names(repos)).toEqual(['Kalacak'])
    expect(await repos.measurements.listByClient(client.id)).toEqual([])
    expect(await repos.recommendations.listByClient(client.id)).toEqual([])
  })

  it('çevrimdışıyken hiçbir şeyi silmez', async () => {
    const { repos, server } = await account()
    const { client } = await withRecords(repos)
    server.online = false
    await expect(repos.clients.erase(client.id)).rejects.toMatchObject({ code: 'offline', message: 'Kalıcı silme için internet bağlantısı gerekir.' })
    expect(await names(repos)).toEqual(['Kalacak', 'Silinecek'])
    expect(await repos.measurements.listByClient(client.id)).toHaveLength(1)
  })

  it('sunucu reddederse cihazdaki kayıtlar kalır', async () => {
    const { repos, server } = await account()
    const { client } = await withRecords(repos)
    server.deleted = 404
    await expect(repos.clients.erase(client.id)).rejects.toMatchObject({ code: 'not_found' })
    expect(await names(repos)).toEqual(['Kalacak', 'Silinecek'])
  })

  it('silindikten sonra eşitlenemese de hata vermez; bekleyen değişiklikleri de kalkar', async () => {
    const { repos, server, indexedDB } = await account()
    const { client } = await withRecords(repos)
    server.syncFails = true
    await repos.clients.erase(client.id)
    expect(await names(repos)).toEqual(['Kalacak'])
    // Yalnızca diğer danışan gönderilmeyi bekler; yeniden açılışta da silinen geri gelmez.
    expect(repos.sync!.status().pending).toBe(1)
    const reopened = await account({ indexedDB })
    expect(await names(reopened.repos)).toEqual(['Kalacak'])
  })

  it('abonelik bitmişken de çalışır', async () => {
    const indexedDB = new IDBFactory()
    const first = await account({ indexedDB })
    const { client } = await withRecords(first.repos)
    await first.repos.sync!.now()
    const { repos } = await account({ indexedDB, plan: { status: 'expired', endsAt: '2020-01-01T00:00:00.000Z', package: null } })
    await repos.clients.erase(client.id)
    expect(await names(repos)).toEqual(['Kalacak'])
  })
})

describe('paketin danışan sınırı', () => {
  it('yeni danışanı durdurur; düzenleme sürer ve arşivlemek yer açar', async () => {
    const { repos } = await account({ plan: { status: 'active', endsAt: '2099-01-01T00:00:00.000Z', package: 'baslangic' } })
    const input = (lastName: string) => ({ firstName: 'Kurgu', lastName, birthDate: null, sex: null, email: null, phone: null, notes: null })
    const first = await repos.clients.create(input('1'))
    for (let i = 2; i <= 15; i++) await repos.clients.create(input(String(i)))
    await expect(repos.clients.create(input('16'))).rejects.toMatchObject({ code: 'restricted', message: expect.stringContaining('15 aktif danışan') })
    await repos.clients.update(first.id, input('Yeni'))
    await repos.clients.setArchived(first.id, true)
    await repos.clients.create(input('16'))
    await expect(repos.clients.setArchived(first.id, false)).rejects.toMatchObject({ code: 'restricted' })
  })
})

describe('hazır besinler ve şart onayı', () => {
  it('besinleri ekletip eşitler', async () => {
    const { repos, server } = await account()
    server.calls.length = 0
    expect(await repos.account!.addStarterFoods()).toEqual({ added: 3, existing: 1 })
    expect(server.calls.indexOf('POST /foods/starter')).toBeLessThan(server.calls.lastIndexOf('POST /sync'))
  })

  it('onayı cihaza da yazar; çevrimdışı açılışta yeniden sorulmaz', async () => {
    const { repos, info, indexedDB } = await account()
    expect(info.termsVersion).toBeNull()
    await repos.account!.acceptTerms('2')
    const offline = createSyncedRepositories({ indexedDB, channel: null, automatic: false, fetch: async () => Promise.reject(new TypeError('fetch failed')) })
    expect((await offline.account!.open()).termsVersion).toBe('2')
  })
})
