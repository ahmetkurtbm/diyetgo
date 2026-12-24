/** Demo yedeğinin gerçek hesaba aktarılması. */
import { randomUUID } from 'node:crypto'
import { createSeedData } from '@diyetgo/shared/seed'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '../test/db'
import { signUp, type client } from '../test/session'

beforeEach(resetDatabase)
afterAll(() => db.$client.end())

const seed = createSeedData('2031-05-01')
const backup = (data: object = seed, version = 7) => JSON.stringify({ version, seededAt: '2031-05-01T09:00:00.000Z', data })
const send = (http: ReturnType<typeof client>, text: string) => http.post('/api/import').set('Content-Type', 'application/json').send(text)
const total = Object.values(seed).reduce((sum, records) => sum + records.length, 0)

type Snapshot = { records: { collection: string; record: { id: string } & Record<string, unknown> }[] }
/** Hesaptaki bir koleksiyonun kayıtları. */
async function recordsOf<T>(http: ReturnType<typeof client>, collection: string): Promise<(T & { id: string })[]> {
  const { records } = (await http.get('/api/sync/snapshot').expect(200)).body as Snapshot
  return records.filter((r) => r.collection === collection).map((r) => r.record as T & { id: string })
}
const push = (user: Awaited<ReturnType<typeof signUp>>, collection: string, id: string, record: unknown) =>
  user.http
    .post('/api/sync')
    .send({ device: randomUUID(), cursor: 1, sentAt: new Date().toISOString(), complete: true, changes: [{ collection, id, changedAt: new Date().toISOString(), base: 1, touched: false, record }] })
    .expect(200)

describe('yedek aktarımı', () => {
  it('iki diyetisyen aynı örnek kayıtları içeren yedeği aktarabilir; kayıtları ayrı kalır', async () => {
    const a = await signUp()
    const b = await signUp()
    const first = (await send(a.http, backup()).expect(200)).body
    expect((await send(b.http, backup()).expect(200)).body).toEqual(first)
    expect(first.added + first.existing).toBe(total)

    const ids = async (http: typeof a.http) => (await recordsOf(http, 'clients')).map((c) => c.id)
    const [idsA, idsB] = [await ids(a.http), await ids(b.http)]
    expect(idsA).toHaveLength(seed.clients.length)
    expect(idsB).toHaveLength(seed.clients.length)
    expect(idsA.filter((id: string) => idsB.includes(id))).toEqual([])
  })

  it('planı öğünleri, içerikleri ve haftalık adetleriyle taşır; aynı adlı öğün türü ikinci kez açılmaz', async () => {
    const { http } = await signUp()
    await send(http, backup()).expect(200)
    const types = await recordsOf<{ name: string }>(http, 'mealTypes')
    expect(new Set(types.map((m) => m.name)).size).toBe(types.length)

    const plans = await recordsOf<{ weeklyQuotas: { mealTypeId: string }[] }>(http, 'mealPlans')
    expect(plans).toHaveLength(seed.mealPlans.length)
    for (const plan of plans) {
      for (const quota of plan.weeklyQuotas) expect(types.map((m) => m.id)).toContain(quota.mealTypeId)
    }
    const counts = await db.$client.query('select (select count(*)::int from plan_meals) as meals, (select count(*)::int from plan_meal_items) as items')
    expect(counts.rows[0]).toEqual({ meals: seed.planMeals.length, items: seed.planMealItems.length })
  })

  it('öğünler yedek aktarılınca da günün sırasında kalır', async () => {
    const { http } = await signUp()
    const names = async () => (await recordsOf<{ name: string; sortOrder: number }>(http, 'mealTypes')).sort((a, b) => a.sortOrder - b.sortOrder).map((m) => m.name)
    const day = ['Kahvaltı', 'Ara öğün 1', 'Öğle', 'Ara öğün 2', 'Akşam', 'Gece ara öğünü']
    expect(await names()).toEqual(day)
    const extra = { ...seed.mealTypes[0]!, id: 'a1b2c3d4-0000-4000-8000-000000000003', name: 'Spor sonrası', sortOrder: 5 }
    await send(http, backup({ ...seed, mealTypes: [...seed.mealTypes, extra] })).expect(200)
    expect(await names()).toEqual([...day.slice(0, 5), 'Spor sonrası', 'Gece ara öğünü'])
  })

  it('aynı yedek yeniden yüklenince kayıtlar çoğalmaz ve sonradan yapılan değişiklikler korunur', async () => {
    const user = await signUp()
    const { http } = user
    await send(http, backup()).expect(200)
    const [changed] = await recordsOf(http, 'clients')
    await push(user, 'clients', changed!.id, { ...changed, firstName: 'Değişen' })
    const [meal] = await recordsOf(http, 'planMeals')
    await push(user, 'planMeals', meal!.id, null)
    expect(await recordsOf(http, 'planMeals')).toHaveLength(seed.planMeals.length - 1)

    expect((await send(http, backup()).expect(200)).body).toEqual({ added: 0, existing: total })
    expect((await recordsOf<{ firstName: string }>(http, 'clients')).find((c) => c.id === changed!.id)?.firstName).toBe('Değişen')
    expect(await recordsOf(http, 'planMeals')).toHaveLength(seed.planMeals.length - 1)
  })

  it('sonraki yedekte yalnızca yeni kayıtlar eklenir', async () => {
    const { http } = await signUp()
    await send(http, backup()).expect(200)
    const extra = { ...seed.clients[0]!, id: 'a1b2c3d4-0000-4000-8000-000000000001', firstName: 'Yeni' }
    expect((await send(http, backup({ ...seed, clients: [...seed.clients, extra] })).expect(200)).body.added).toBe(1)
  })

  it('bozuk yedeği reddeder ve hesapta hiçbir şey değiştirmez', async () => {
    const { http } = await signUp()
    const [ingredient] = seed.recipeIngredients
    // Tarif hazır listede yoktur; yeni eklendiği için malzemesi de eklenmeye çalışılır.
    const food = seed.foods.find((f) => f.recipeYieldG !== null)!
    const bad = [
      'yedek değil',
      backup(seed, 99),
      backup({ ...seed, clients: [] }),
      // Veritabanı kuralı: tarif kendisinin malzemesi olamaz.
      backup({ ...seed, recipeIngredients: [{ ...(ingredient ?? { id: 'a1b2c3d4-0000-4000-8000-000000000002', quantity: 1, sortOrder: 0, createdAt: food.createdAt, updatedAt: food.updatedAt }), recipeId: food.id, foodId: food.id }] }),
    ]
    for (const text of bad) expect((await send(http, text).expect(400)).body.error.code).toBe('validation')
    expect(await recordsOf(http, 'clients')).toEqual([])
  })
})
