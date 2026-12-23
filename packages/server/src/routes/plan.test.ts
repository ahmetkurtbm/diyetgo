/** Abonelik: deneme süresi, süre bitince salt okunur hesap. */
import { createSeedData } from '@diyetgo/shared/seed'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { ACCOUNT_HEADER, createApp } from '../app'
import { IDENTITY_HEADER } from '../identity'
import { db, resetDatabase } from '../test/db'
import { signUp, TEST_SECRET } from '../test/session'

beforeEach(resetDatabase)
afterAll(() => db.$client.end())

const DAY_MS = 86_400_000
const priced = createApp(db, { signingSecret: TEST_SECRET, plansOpen: true })

/** Aboneliğin açık olduğu sunucuda yeni bir diyetisyen. */
async function member() {
  const account = await signUp()
  const headers = { [IDENTITY_HEADER]: account.identity, [ACCOUNT_HEADER]: account.userId }
  const get = (url: string) => request(priced).get(url).set(headers)
  const push = (changes: object[]) => request(priced).post('/api/sync').set(headers).send({ device: randomUUID(), cursor: 0, sentAt: new Date().toISOString(), complete: true, changes })
  const restore = () => {
    const backup = { version: 7, seededAt: '2031-05-01T09:00:00.000Z', data: createSeedData('2031-05-01') }
    return request(priced).post('/api/import').set(headers).set('Content-Type', 'application/json').send(JSON.stringify(backup))
  }
  const plan = async () => (await get('/api/me').expect(200)).body.plan as { status: string; endsAt: string; package: string | null }
  const remove = () => request(priced).delete('/api/account').set(headers)
  return { ...account, get, push, restore, plan, remove }
}

function change() {
  const now = new Date().toISOString()
  const id = randomUUID()
  const record = { id, firstName: 'Kurgu', lastName: 'Danışan', birthDate: null, sex: null, email: null, phone: null, notes: null, archivedAt: null, createdAt: now, updatedAt: now }
  return { collection: 'clients', id, changedAt: now, base: 0, touched: false, record }
}

/** Deneme bitişini şimdiden `days` gün öteye (geçmiş için eksi) alır. */
const endTrial = (authId: string, days: number) => db.$client.query('update subscriptions set trial_ends_at = $2 where auth_id = $1', [authId, new Date(Date.now() + days * DAY_MS)])

describe('abonelik', () => {
  it('kapalıyken plan boştur, deneme tutulmaz ve sınır yoktur', async () => {
    const { http, user } = await signUp()
    expect((await http.get('/api/me').expect(200)).body.plan).toBeNull()
    await db.$client.query("insert into subscriptions (auth_id, trial_ends_at) values ($1, now() - interval '30 days')", [user.authId])
    await http.post('/api/sync').send({ device: randomUUID(), cursor: 0, sentAt: new Date().toISOString(), complete: true, changes: [change()] }).expect(200)
  })

  it('ilk girişte 14 günlük deneme başlar; tekrar girişte ve veriler silinince uzamaz', async () => {
    const account = await member()
    const first = await account.plan()
    expect(first).toMatchObject({ status: 'trial', package: null })
    expect(Math.abs(Date.parse(first.endsAt) - Date.now() - 14 * DAY_MS)).toBeLessThan(60_000)
    expect(await account.plan()).toEqual(first)

    await account.remove().expect(204)
    // Aynı kişi yeniden girince hesabı boş açılır ama denemesi kaldığı yerden sürer.
    const again = await request(priced).get('/api/me').set(IDENTITY_HEADER, account.identity).expect(200)
    expect(again.body.plan).toEqual(first)
  })

  it('süre ve 3 günlük tolerans dolunca değişiklik ve yedek reddedilir, okuma çalışır', async () => {
    const account = await member()
    await account.plan()
    await endTrial(account.user.authId, -4)
    expect((await account.plan()).status).toBe('expired')
    expect((await account.push([change()]).expect(409)).body.error.code).toBe('restricted')
    expect((await account.restore().expect(409)).body.error.code).toBe('restricted')
    await account.push([]).expect(200)
    await account.get('/api/sync/snapshot').expect(200)
    await account.remove().expect(204)
  })

  it('tolerans içinde değişiklik kabul edilir', async () => {
    const account = await member()
    await account.plan()
    await endTrial(account.user.authId, -2)
    expect((await account.plan()).status).toBe('expired')
    await account.push([change()]).expect(200)
  })

  it('ödenmiş dönem sürüyorsa hesap aktiftir', async () => {
    const account = await member()
    await account.plan()
    await endTrial(account.user.authId, -30)
    const paidUntil = new Date(Date.now() + 30 * DAY_MS)
    await db.$client.query('update subscriptions set paid_until = $2 where auth_id = $1', [account.user.authId, paidUntil])
    expect(await account.plan()).toMatchObject({ status: 'active', endsAt: paidUntil.toISOString() })
    await account.push([change()]).expect(200)
  })

  it('bir hesabın süresi diğerini etkilemez', async () => {
    const [ended, running] = [await member(), await member()]
    await ended.plan()
    await running.plan()
    await endTrial(ended.user.authId, -4)
    await ended.push([change()]).expect(409)
    await running.push([change()]).expect(200)
    expect((await running.plan()).status).toBe('trial')
  })

  it('paketin aktif danışan sınırı yeni danışanı durdurur; arşivlemek yer açar', async () => {
    const account = await member()
    await account.plan()
    await db.$client.query("update subscriptions set paid_until = now() + interval '30 days', package = 'baslangic' where auth_id = $1", [account.user.authId])
    expect(await account.plan()).toMatchObject({ status: 'active', package: 'baslangic' })
    // Çevrimdışı cihazlar için 3 danışanlık pay vardır.
    const clients = Array.from({ length: 18 }, change)
    await account.push(clients).expect(200)
    const refused = await account.push([change()]).expect(409)
    expect(refused.body.error).toMatchObject({ code: 'restricted', message: expect.stringContaining('15 aktif danışan') })
    expect((await account.restore().expect(409)).body.error.code).toBe('restricted')

    const at = new Date().toISOString()
    const edited = { ...clients[0]!, changedAt: at, base: 1, record: { ...clients[0]!.record, notes: 'Düzenlendi', updatedAt: at } }
    await account.push([edited]).expect(200)
    const archived = { ...clients[1]!, changedAt: at, base: 1, record: { ...clients[1]!.record, archivedAt: at, updatedAt: at } }
    await account.push([archived, change()]).expect(200)
  })

  it('paketi yazılmamış ödeme sınırsızdır', async () => {
    const account = await member()
    await account.plan()
    await db.$client.query("update subscriptions set paid_until = now() + interval '30 days' where auth_id = $1", [account.user.authId])
    expect((await account.plan()).package).toBe('sinirsiz')
    await account.push(Array.from({ length: 60 }, change)).expect(200)
  })
})
