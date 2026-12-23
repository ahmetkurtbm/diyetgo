/** Danışanın ekranı: davet, bağlanma, yalnızca kendi verisini görme ve erişimin kapanması. */
import { createSeedData } from '@diyetgo/shared/seed'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '../test/db'
import { client, sign, signUp } from '../test/session'

beforeEach(resetDatabase)
afterAll(() => db.$client.end())

const seed = createSeedData('2031-05-01')
type Account = Awaited<ReturnType<typeof signUp>>
type Named = { id: string; firstName: string; clientId: string; kind: string; notes: string | null }

/** Örnek kayıtları olan diyetisyen; kimlikler hesaba özeldir. */
async function dietitian(name?: string) {
  const account = await signUp(name)
  await account.http.post('/api/import').set('Content-Type', 'application/json').send(JSON.stringify({ version: 7, seededAt: '2031-05-01T09:00:00.000Z', data: seed })).expect(200)
  const rows = async (table: string) => (await db.$client.query(`select * from ${table} where owner_id = $1`, [account.userId])).rows as Record<string, unknown>[]
  const plans = (await rows('meal_plans')).map((p) => ({ id: p.id as string, clientId: p.client_id as string, kind: p.kind as string }))
  return { account, rows, plans, clientId: plans.find((p) => p.kind === 'daily')!.clientId, plan: plans.find((p) => p.kind === 'daily')! }
}

async function visitor() {
  const user = { authId: randomUUID(), name: 'Danışan Kişi', email: `${randomUUID()}@example.com` }
  return { user, http: client(await sign(user)) }
}
const invite = async (account: Account, clientId: string) => (await account.http.post(`/api/clients/${clientId}/access`).expect(200)).body.token as string

async function connect(account: Account, clientId: string) {
  const token = await invite(account, clientId)
  const person = await visitor()
  const { id } = (await person.http.post('/api/portal/accept').send({ token }).expect(200)).body
  return { ...person, id: id as string, token }
}

describe('davet', () => {
  it('bağlantı bir kez çalışır ve danışana diyetisyen hesabı açılmaz', async () => {
    const { account, clientId } = await dietitian('Naz Diyetisyen')
    const token = await invite(account, clientId)
    const person = await visitor()
    expect((await person.http.post('/api/portal/invite').send({ token }).expect(200)).body).toEqual({ dietitianName: 'Naz Diyetisyen' })
    await person.http.post('/api/portal/accept').send({ token }).expect(200)
    const other = await visitor()
    await other.http.post('/api/portal/accept').send({ token }).expect(404)
    await other.http.post('/api/portal/invite').send({ token }).expect(404)

    expect((await account.http.get(`/api/clients/${clientId}/access`).expect(200)).body).toMatchObject({ state: 'connected', email: person.user.email })
    expect((await person.http.get('/api/me').expect(403)).body.error.code).toBe('client_account')
    expect((await db.$client.query('select 1 from users where auth_id = $1', [person.user.authId])).rowCount).toBe(0)
  })

  it('aynı anda açan iki kişiden yalnızca biri bağlanır', async () => {
    const { account, clientId } = await dietitian()
    const token = await invite(account, clientId)
    const people = await Promise.all([visitor(), visitor()])
    const statuses = await Promise.all(people.map(async ({ http }) => (await http.post('/api/portal/accept').send({ token })).status))
    expect(statuses.sort()).toEqual([200, 404])
  })

  it('yeni davet eskisini, süre de bağlantıyı geçersiz kılar; anahtar açık saklanmaz', async () => {
    const { account, clientId, rows } = await dietitian()
    const old = await invite(account, clientId)
    const current = await invite(account, clientId)
    expect(JSON.stringify(await rows('client_access'))).not.toContain(current)
    const person = await visitor()
    await person.http.post('/api/portal/accept').send({ token: old }).expect(404)
    await db.$client.query("update client_access set token_expires_at = now() - interval '1 second'")
    await person.http.post('/api/portal/accept').send({ token: current }).expect(404)
    await person.http.post('/api/portal/accept').send({ token: 'x' }).expect(400)
  })

  it('diyetisyen kendi bağlantısını kullanamaz, bağlı danışan yanlışlıkla düşürülmez', async () => {
    const { account, clientId } = await dietitian()
    const token = await invite(account, clientId)
    await account.http.post('/api/portal/accept').send({ token }).expect(409)
    await (await visitor()).http.post('/api/portal/accept').send({ token }).expect(200)
    await account.http.post(`/api/clients/${clientId}/access`).expect(409)
  })

  it('başka diyetisyenin danışanı davet edilemez, erişimi görülemez ve kapatılamaz', async () => {
    const a = await dietitian()
    const b = await signUp()
    const person = await connect(a.account, a.clientId)
    await b.http.post(`/api/clients/${a.clientId}/access`).expect(404)
    expect((await b.http.get(`/api/clients/${a.clientId}/access`).expect(200)).body).toEqual({ state: 'none' })
    await b.http.delete(`/api/clients/${a.clientId}/access`).expect(204)
    await person.http.get(`/api/portal/${person.id}`).expect(200)
    await b.http.get(`/api/plans/${a.plan.id}/share`).expect(404)
    await b.http.post(`/api/plans/${a.plan.id}/share`).send({ shared: true }).expect(404)
  })
})

describe('danışanın gördükleri', () => {
  it('plan paylaşılmadan görünmez; paylaşılınca yalnızca o plan, notlar olmadan gelir', async () => {
    const { account, clientId, plan, plans } = await dietitian()
    await db.$client.query("update plan_meals set notes = 'GIZLI NOT'")
    for (const table of ['meal_plans', 'clients', 'measurements', 'appointments']) await db.$client.query(`update ${table} set notes = 'GIZLI NOT'`)
    const person = await connect(account, clientId)
    expect((await person.http.get(`/api/portal/${person.id}`).expect(200)).body.plans).toEqual([])

    expect((await account.http.post(`/api/plans/${plan.id}/share`).send({ shared: true }).expect(200)).body).toEqual({ shared: true, access: 'connected' })
    // Başka danışanın paylaşılan planı görünmez.
    for (const other of plans.filter((p) => p.clientId !== clientId)) await account.http.post(`/api/plans/${other.id}/share`).send({ shared: true }).expect(200)
    const response = await person.http.get(`/api/portal/${person.id}`).expect(200)
    const { body } = response
    expect(body.plans.map((p: Named) => p.id)).toEqual([plan.id])
    expect(body.items.length).toBeGreaterThan(0)
    expect(new Set(body.items.map((i: { foodId: string }) => i.foodId))).toEqual(new Set(body.foods.map((f: Named) => f.id)))
    expect(response.text).not.toContain('GIZLI NOT')
    expect(response.text).not.toContain(account.user.email)

    await account.http.post(`/api/plans/${plan.id}/share`).send({ shared: false }).expect(200)
    expect((await person.http.get(`/api/portal/${person.id}`).expect(200)).body.plans).toEqual([])
  })

  it('başka danışana aktarılan planın paylaşımı geçersiz olur', async () => {
    const { account, clientId, plan, rows } = await dietitian()
    const other = (await rows('clients')).find((c) => c.id !== clientId && !c.archived_at)!.id as string
    const second = await connect(account, other)
    await account.http.post(`/api/plans/${plan.id}/share`).send({ shared: true }).expect(200)
    await db.$client.query('update meal_plans set client_id = $1 where id = $2', [other, plan.id])
    expect((await second.http.get(`/api/portal/${second.id}`).expect(200)).body.plans).toEqual([])
    expect((await account.http.get(`/api/plans/${plan.id}/share`).expect(200)).body.shared).toBe(false)
  })

  it('başkasının bağlantısı açılamaz ve danışan diyetisyen uçlarını kullanamaz', async () => {
    const { account, clientId } = await dietitian()
    const person = await connect(account, clientId)
    const other = await visitor()
    await other.http.get(`/api/portal/${person.id}`).expect(404)
    await other.http.post(`/api/portal/${person.id}/weight`).send({ weightKg: 70 }).expect(404)
    await other.http.delete(`/api/portal/${person.id}`).expect(404)
    // Diyetisyenin hesap kimliğini bilse bile.
    const forged = client(await sign(person.user), account.userId)
    await forged.get('/api/sync/snapshot').expect(403)
    await forged.delete(`/api/clients/${clientId}`).expect(403)
  })

  it('erişim kapanınca, danışan arşivlenince veya silinince hiçbir şey görünmez', async () => {
    const { account, clientId } = await dietitian()
    const person = await connect(account, clientId)
    await db.$client.query('update clients set archived_at = now() where id = $1', [clientId])
    await person.http.get(`/api/portal/${person.id}`).expect(404)
    await db.$client.query('update clients set archived_at = null where id = $1', [clientId])
    await account.http.delete(`/api/clients/${clientId}/access`).expect(204)
    await person.http.get(`/api/portal/${person.id}`).expect(404)
    expect((await person.http.get('/api/portal').expect(200)).body.connections).toEqual([])
    await person.http.get('/api/me').expect(403)

    const again = await connect(account, clientId)
    await account.http.delete(`/api/clients/${clientId}`).expect(204)
    await again.http.get(`/api/portal/${again.id}`).expect(404)
    expect((await db.$client.query('select 1 from client_access')).rowCount).toBe(0)
  })

  it('danışan erişimini kendisi kapatır; hesap silme de çalışır', async () => {
    const { account, clientId, plan } = await dietitian()
    const person = await connect(account, clientId)
    await account.http.post(`/api/plans/${plan.id}/share`).send({ shared: true }).expect(200)
    await person.http.delete(`/api/portal/${person.id}`).expect(204)
    expect((await account.http.get(`/api/clients/${clientId}/access`).expect(200)).body).toEqual({ state: 'revoked' })
    await account.http.delete('/api/account').expect(204)
  })
})

describe('kilo', () => {
  it('günde tek kayıt olur, diyetisyenin ölçümü değişmez ve cihazlara iletilir', async () => {
    const { account, clientId, rows } = await dietitian()
    const person = await connect(account, clientId)
    const before = (await rows('measurements')).length
    const revision = async () => (await db.$client.query('select revision from users where id = $1', [account.userId])).rows[0].revision as number
    const start = await revision()
    await person.http.post(`/api/portal/${person.id}/weight`).send({ weightKg: 71.5 }).expect(204)
    await person.http.post(`/api/portal/${person.id}/weight`).send({ weightKg: 70.5 }).expect(204)
    const after = await rows('measurements')
    expect(after).toHaveLength(before + 1)
    expect(after.filter((m) => m.notes === 'Danışan girdi.').map((m) => m.weight_kg)).toEqual([70.5])
    expect(await revision()).toBe(start + 2)
    for (const weightKg of [0, -5, 'abc', null, undefined, 5000]) await person.http.post(`/api/portal/${person.id}/weight`).send({ weightKg }).expect(400)
  })
})
