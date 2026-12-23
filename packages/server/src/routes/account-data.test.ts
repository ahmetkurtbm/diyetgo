/** Hazır besin listesi, yedeğin geri yüklenmesi, danışanın kalıcı silinmesi, onay ve erişim kaydı. */
import { USDA_SOURCE_PREFIX, type ClientInput } from '@diyetgo/shared'
import { createSeedData, createStarterFoods, STARTER_FOOD_SOURCE } from '@diyetgo/shared/seed'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { ACCOUNT_HEADER, createApp } from '../app'
import { IDENTITY_HEADER } from '../identity'
import { db, resetDatabase } from '../test/db'
import { closeServer, createDevice, type Device } from '../test/device'
import { client, sign, signUp, TEST_SECRET } from '../test/session'

beforeEach(resetDatabase)
afterAll(async () => {
  await closeServer()
  await db.$client.end()
})

const STARTERS = createStarterFoods('2031-05-01').length
const seed = createSeedData('2031-05-01')

type Account = Awaited<ReturnType<typeof signUp>>
type Data = Record<string, (Record<string, unknown> & { id: string })[]>

/** Hesabın bütün kayıtları, yedek dosyasındaki biçimde. */
async function dataOf(account: Account): Promise<Data> {
  const data: Data = Object.fromEntries(Object.keys(seed).map((name) => [name, []]))
  let after: string | null = null
  do {
    const page: { records: { collection: string; record: Data[string][number] }[]; next: string | null } = (await account.http.get('/api/sync/snapshot').query(after ? { after } : {}).expect(200)).body
    for (const { collection, record } of page.records) data[collection]!.push(record)
    after = page.next
  } while (after)
  return data
}
const restore = (account: Account, data: object) =>
  account.http.post('/api/import').set('Content-Type', 'application/json').send(JSON.stringify({ version: 7, seededAt: '2031-05-01T09:00:00.000Z', data }))
const countOf = async (from: string) => (await db.$client.query<{ n: number }>(`select count(*)::int as n from ${from}`)).rows[0]!.n
const eventsOf = async ({ user }: Account) =>
  (await db.$client.query<{ event: string; detail: string | null }>('select event, detail from account_events where auth_id = $1 order by created_at', [user.authId])).rows

describe('hazır besin listesi', () => {
  it('yeni hesap tarif içermeyen besinlerle açılır; her değerin ne olduğu görünür', async () => {
    const account = await signUp()
    const foods = (await dataOf(account)).foods!
    expect(STARTERS).toBeGreaterThan(100)
    expect(foods).toHaveLength(STARTERS)
    expect(foods.every((f) => f.recipeYieldG === null)).toBe(true)
    // Kaynaklı değerler kaynağını taşır, diğerleri doğrulanmamış görünür.
    expect(foods.every((f) => (f.isSample ? f.source === STARTER_FOOD_SOURCE : String(f.source).startsWith(USDA_SOURCE_PREFIX)))).toBe(true)
    expect(Math.abs(Date.now() - Date.parse(foods[0]!.createdAt as string))).toBeLessThan(60_000)
  })

  it('eksikler eklenir, tekrar çağrı çoğaltmaz ve diğer cihaz eklenenleri alır', async () => {
    const account = await signUp()
    const device = await createDevice(account.identity)
    await device.open()
    expect((await account.http.post('/api/foods/starter').expect(200)).body).toEqual({ added: 0, existing: STARTERS })

    const [first, second] = await device.repos.foods.list()
    await device.repos.foods.remove(first!.id)
    await device.repos.foods.remove(second!.id)
    await device.sync.now()
    expect((await account.http.post('/api/foods/starter').expect(200)).body).toEqual({ added: 2, existing: STARTERS - 2 })
    expect((await account.http.post('/api/foods/starter').expect(200)).body).toEqual({ added: 0, existing: STARTERS })
    await device.sync.now()
    expect(await device.repos.foods.list()).toHaveLength(STARTERS)
  })

  it('iki hesap aynı anda besin alır; kayıtları ayrıdır', async () => {
    const [a, b] = await Promise.all([signUp(), signUp()])
    await db.$client.query('delete from foods')
    for (const response of await Promise.all([a, b].map((x) => x.http.post('/api/foods/starter').expect(200)))) {
      expect(response.body).toEqual({ added: STARTERS, existing: 0 })
    }
    const [idsA, idsB] = [(await dataOf(a)).foods!.map((f) => f.id), (await dataOf(b)).foods!.map((f) => f.id)]
    expect(idsA.filter((id) => idsB.includes(id))).toEqual([])
  })

  it('demo yedeği aktarılınca hazır besinler çoğalmaz', async () => {
    const account = await signUp()
    await restore(account, seed).expect(200)
    expect((await dataOf(account)).foods).toHaveLength(seed.foods.length)
    expect((await account.http.post('/api/foods/starter').expect(200)).body.added).toBe(0)
  })
})

describe('dışa aktarımın geri yüklenmesi', () => {
  it('aynı hesaba yüklenince hiçbir şey çoğalmaz', async () => {
    const account = await signUp()
    await restore(account, seed).expect(200)
    const before = await dataOf(account)
    const total = Object.values(before).reduce((sum, records) => sum + records.length, 0)
    expect((await restore(account, before).expect(200)).body).toEqual({ added: 0, existing: total })
    expect(await dataOf(account)).toEqual(before)
  })

  it('başka hesaba yüklenince ilişkiler korunur ve hazır besinler çoğalmaz', async () => {
    const [from, to] = [await signUp(), await signUp()]
    await restore(from, seed).expect(200)
    const source = await dataOf(from)
    await restore(to, source).expect(200)
    const copy = await dataOf(to)
    for (const name of Object.keys(seed)) expect(copy[name], name).toHaveLength(source[name]!.length)

    // Bağların gösterdiği kayıtların adları iki hesapta aynıdır.
    const links = (data: Data) => {
      const nameOf = (collection: string, id: unknown) => {
        const found = data[collection]!.find((r) => r.id === id)!
        return (found.name ?? found.title ?? found.firstName) as string
      }
      return [
        ...data.planMealItems!.map((i) => `${nameOf('foods', i.foodId)}:${String(i.quantity)}`),
        ...data.recipeIngredients!.map((i) => `${nameOf('foods', i.recipeId)}>${nameOf('foods', i.foodId)}`),
        ...data.mealPlans!.map((p) => `${nameOf('clients', p.clientId)}/${String(p.title)}`),
      ].sort()
    }
    expect(links(copy)).toEqual(links(source))
    // İkinci yükleme de çoğaltmaz.
    expect((await restore(to, source).expect(200)).body.added).toBe(0)
  })
})

const person = (firstName: string, notes: string): ClientInput => ({ firstName, lastName: 'Kurgu', birthDate: null, sex: null, email: null, phone: null, notes })

/** Her türden kaydı olan bir danışan; bütün metinleri `mark` ile başlar. */
async function addPatient(device: Device, mark: string, month: string) {
  const { repos } = device
  const patient = await repos.clients.create(person(`${mark}-ad`, `${mark}-not`))
  const measure = (notes: string) => ({ clientId: patient.id, measuredOn: '2031-05-01', weightKg: 70, heightCm: 170, waistCm: null, hipCm: null, thighCm: null, bodyFatPct: null, notes })
  const measurement = await repos.measurements.create(measure(`${mark}-ölçüm`))
  const old = await repos.measurements.create(measure(`${mark}-eski-ölçüm`))
  await repos.appointments.create({ clientId: patient.id, startsAt: `2031-${month}-01T09:00:00.000Z`, endsAt: `2031-${month}-01T09:30:00.000Z`, status: 'scheduled', notes: `${mark}-randevu` })
  await repos.goals.create({ clientId: patient.id, validFrom: '2031-05-01', validTo: null, energyKcal: 1800, proteinG: 90, carbsG: 200, fatG: 60, method: 'manual', activityFactor: null, notes: `${mark}-hedef` })
  await repos.medications.create({ clientId: patient.id, name: `${mark}-ilaç`, dose: null, frequency: null, startedOn: null, endedOn: null, notes: null })
  await repos.conditions.create({ clientId: patient.id, name: `${mark}-hastalık`, diagnosedOn: null, notes: null })
  await repos.recommendations.create({ clientId: patient.id, givenOn: '2031-05-01', text: `${mark}-öneri` })
  const [type] = await repos.mealTypes.list()
  const [food] = await repos.foods.list()
  const plans = []
  for (const title of [`${mark}-plan`, `${mark}-eski-plan`]) {
    const plan = await repos.mealPlans.create({ clientId: patient.id, title, startDate: '2031-05-01', endDate: '2031-05-07', notes: null, kind: 'daily', weeklyQuotas: [] })
    const meal = await repos.mealPlans.addMeal({ mealPlanId: plan.id, dayNumber: 1, mealTypeId: type!.id, time: null, notes: `${mark}-öğün` })
    await repos.mealPlans.addItem({ planMealId: meal.id, foodId: food!.id, quantity: 100, sortOrder: 0, notes: `${mark}-içerik` })
    plans.push({ plan, meal })
  }
  await device.sync.now()
  // Silmeden önce tek tek silinmiş kayıtların da izi kalmamalı.
  await repos.measurements.remove(old.id)
  await repos.mealPlans.remove(plans[1]!.plan.id)
  await repos.clients.update(patient.id, person(`${mark}-yeni-ad`, `${mark}-yeni-not`))
  await device.sync.now()
  expect(device.sync.status()).toMatchObject({ state: 'idle', pending: 0 })
  return { patient, measurement, plan: plans[0]!.plan, meal: plans[0]!.meal, oldIds: [old.id, plans[1]!.plan.id, plans[1]!.meal.id] }
}

/** Veritabanının kayıt tabloları ve geçmiş; `text` içlerinde metin aramak içindir. */
async function dump() {
  const tables = ['clients', 'measurements', 'appointments', 'client_goals', 'client_medications', 'client_conditions', 'client_recommendations', 'meal_plans', 'plan_meals', 'plan_meal_items', 'record_changes', 'account_events']
  const rows = await Promise.all(tables.map(async (table) => (await db.$client.query<Record<string, unknown>>(`select * from ${table} t order by t::text`)).rows))
  return { rows: Object.fromEntries(tables.map((table, i) => [table, rows[i]!])), text: JSON.stringify(rows) }
}

async function patients() {
  const account = await signUp()
  const a = await createDevice(account.identity)
  const b = await createDevice(account.identity)
  await a.open()
  const erased = await addPatient(a, 'sil', '05')
  const kept = await addPatient(a, 'kal', '06')
  await b.open()
  return { account, a, b, erased, kept }
}

describe('danışanı kalıcı silme', () => {
  it('tablolarda ve geçmişte içerik kalmaz; diğer danışan etkilenmez; ikinci cihaz silmeyi alır', async () => {
    const { account, b, erased, kept } = await patients()
    const keptBefore = (await dataOf(account)).clients!.find((c) => c.id === kept.patient.id)
    const countKept = () => countOf("record_changes where previous::text like '%kal-%'")
    const historyBefore = await countKept()
    expect(historyBefore).toBeGreaterThan(0)

    await account.http.delete(`/api/clients/${erased.patient.id.toUpperCase()}`).expect(204)

    const { rows, text } = await dump()
    expect(text).not.toContain('sil-')
    const history = JSON.stringify(rows.record_changes!.map((r) => r.previous))
    for (const id of [erased.patient.id, erased.measurement.id, erased.plan.id, erased.meal.id, ...erased.oldIds]) expect(history).not.toContain(id)
    // Kimlik satırları kalır.
    expect(rows.record_changes!.some((r) => r.record_id === erased.patient.id && r.deleted === true && r.previous === null)).toBe(true)
    expect(await countKept()).toBe(historyBefore)
    expect((await dataOf(account)).clients).toEqual([keptBefore])
    expect(await countOf('plan_meal_items')).toBe(1)

    await b.sync.now()
    expect(b.sync.status()).toMatchObject({ state: 'idle', pending: 0 })
    const contents = await b.contents()
    expect(contents.clients.map((c) => c.id)).toEqual([kept.patient.id])
    expect(contents.plans.map((p) => p.plan.id)).toEqual([kept.plan.id])
    expect(JSON.stringify(contents)).not.toContain('sil-')
    expect((await eventsOf(account)).map((e) => e.event)).toContain('client_erased')
  })

  it('çevrimdışı düzenleme ve yeni alt kayıt danışanı geri getirmez, cihazdan da silinir', async () => {
    const { account, b, erased, kept } = await patients()
    b.network.online = false
    await b.repos.clients.update(erased.patient.id, person('sil-geri', 'sil-geri-not'))
    await b.repos.recommendations.create({ clientId: erased.patient.id, givenOn: '2031-05-02', text: 'sil-geri-öneri' })
    await b.repos.measurements.update(erased.measurement.id, { clientId: erased.patient.id, measuredOn: '2031-05-02', weightKg: 71, heightCm: null, waistCm: null, hipCm: null, thighCm: null, bodyFatPct: null, notes: 'sil-geri-ölçüm' })
    const [food] = await b.repos.foods.list()
    await b.repos.mealPlans.addItem({ planMealId: erased.meal.id, foodId: food!.id, quantity: 10, sortOrder: 1, notes: 'sil-geri-içerik' })

    await account.http.delete(`/api/clients/${erased.patient.id}`).expect(204)
    b.network.online = true
    await b.sync.now()

    expect(b.sync.status()).toMatchObject({ state: 'idle', pending: 0 })
    expect((await dump()).text).not.toContain('sil-')
    const contents = await b.contents()
    expect(contents.clients.map((c) => c.id)).toEqual([kept.patient.id])
    expect(JSON.stringify(contents)).not.toContain('sil-')
    expect(await b.repos.recommendations.listByClient(erased.patient.id)).toEqual([])
  })

  it('daha önce silinmiş danışanın geçmişi de temizlenir; hiç olmayan için not_found döner', async () => {
    const account = await signUp()
    const a = await createDevice(account.identity)
    await a.open()
    const c = await a.repos.clients.create(person('sil-ad', 'sil-not'))
    await a.sync.now()
    await a.repos.clients.remove(c.id)
    await a.sync.now()
    expect((await dump()).text).toContain('sil-')

    await account.http.delete(`/api/clients/${c.id}`).expect(204)
    expect((await dump()).text).not.toContain('sil-')
    await account.http.delete(`/api/clients/${c.id}`).expect(204)
    expect((await eventsOf(account)).filter((e) => e.event === 'client_erased')).toHaveLength(1)
    expect((await account.http.delete(`/api/clients/${randomUUID()}`).expect(404)).body.error.code).toBe('not_found')
    await account.http.delete('/api/clients/abc').expect(400)
  })

  it('başka hesap silemez ve geçmişine dokunamaz', async () => {
    const { account, erased } = await patients()
    const attacker = await signUp('Saldırgan')
    const before = (await dump()).rows
    await attacker.http.delete(`/api/clients/${erased.patient.id}`).expect(404)
    await client(attacker.identity, account.userId).delete(`/api/clients/${erased.patient.id}`).expect(409)
    await client().delete(`/api/clients/${erased.patient.id}`).expect(403)
    await client(await sign(null)).delete(`/api/clients/${erased.patient.id}`).expect(401)
    expect((await dump()).rows).toEqual(before)
  })

  it('abonelik süresi bitmişken de çalışır; hazır besin eklenmez, onay verilebilir', async () => {
    const account = await signUp()
    const priced = createApp(db, { signingSecret: TEST_SECRET, plansOpen: true })
    const headers = { [IDENTITY_HEADER]: account.identity, [ACCOUNT_HEADER]: account.userId }
    const a = await createDevice(account.identity)
    await a.open()
    const c = await a.repos.clients.create(person('sil-ad', 'sil-not'))
    await a.sync.now()
    await db.$client.query("insert into subscriptions (auth_id, trial_ends_at) values ($1, now() - interval '30 days')", [account.user.authId])

    expect((await request(priced).post('/api/foods/starter').set(headers).expect(409)).body.error.code).toBe('restricted')
    await request(priced).post('/api/terms').set(headers).send({ version: '1.0' }).expect(204)
    await request(priced).delete(`/api/clients/${c.id}`).set(headers).expect(204)
    expect(await countOf('clients')).toBe(0)
  })
})

describe('onay ve erişim kaydı', () => {
  it('onaylanan sürüm /api/me yanıtında görünür; aynı sürüm ikinci kez yazılmaz', async () => {
    const account = await signUp()
    const version = async () => (await account.http.get('/api/me').expect(200)).body.termsVersion as string | null
    expect(await version()).toBeNull()
    await Promise.all([1, 2].map(() => account.http.post('/api/terms').send({ version: '2031-05.1' }).expect(204)))
    expect(await version()).toBe('2031-05.1')
    await account.http.post('/api/terms').send({ version: '2' }).expect(204)
    await account.http.post('/api/terms').send({ version: '2031-05.1' }).expect(204)
    expect(await version()).toBe('2')
    expect(await eventsOf(account)).toEqual([{ event: 'terms_accepted', detail: '2031-05.1' }, { event: 'terms_accepted', detail: '2' }])

    for (const body of [{}, { version: '' }, { version: 'a b' }, { version: 'x'.repeat(21) }, { version: 3 }]) {
      expect((await account.http.post('/api/terms').send(body).expect(400)).body.error.code).toBe('validation')
    }
    const other = await signUp()
    expect((await other.http.get('/api/me').expect(200)).body.termsVersion).toBeNull()
    await client(account.identity, other.userId).post('/api/terms').send({ version: '3' }).expect(409)
  })

  it('kopyalama, aktarma ve silme yazılır; veriler silinince onay kaydı kalır', async () => {
    const account = await signUp()
    await account.http.post('/api/terms').send({ version: '1' }).expect(204)
    await account.http.get('/api/sync/snapshot').expect(200)
    await account.http.get('/api/sync/snapshot').query({ after: 'foods' }).expect(200)
    await restore(account, seed).expect(200)
    await restore(account, { ...seed, clients: [] }).expect(400)
    await account.http.delete('/api/account').expect(204)
    expect((await eventsOf(account)).map((e) => e.event)).toEqual(['terms_accepted', 'data_copied', 'data_imported', 'data_erased'])
    // Yeniden girişte hesap boş açılır, onay korunur.
    expect((await client(account.identity).get('/api/me').expect(200)).body.termsVersion).toBe('1')
  })

  it('iki yıldan eski kayıtlar silinir, onay kalır', async () => {
    const account = await signUp()
    await db.$client.query(
      "insert into account_events (auth_id, event, created_at) values ($1, 'data_copied', now() - interval '25 months'), ($1, 'terms_accepted', now() - interval '25 months'), ($1, 'data_imported', now() - interval '23 months')",
      [account.user.authId],
    )
    await account.http.get('/api/sync/snapshot').expect(200)
    expect((await eventsOf(account)).map((e) => e.event)).toEqual(['terms_accepted', 'data_imported', 'data_copied'])
  })
})
