/** Demo yedeğinin gerçek hesaba aktarılması. */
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

describe('yedek aktarımı', () => {
  it('iki diyetisyen aynı örnek kayıtları içeren yedeği aktarabilir; kayıtları ayrı kalır', async () => {
    const a = await signUp()
    const b = await signUp()
    const first = (await send(a.http, backup()).expect(200)).body
    expect((await send(b.http, backup()).expect(200)).body).toEqual(first)
    expect(first.added + first.existing).toBe(total)

    const ids = async (http: typeof a.http) => (await http.get('/api/clients').query({ includeArchived: 'true' }).expect(200)).body.map((c: { id: string }) => c.id)
    const [idsA, idsB] = [await ids(a.http), await ids(b.http)]
    expect(idsA).toHaveLength(seed.clients.length)
    expect(idsB).toHaveLength(seed.clients.length)
    expect(idsA.filter((id: string) => idsB.includes(id))).toEqual([])
    await b.http.get(`/api/clients/${idsA[0]}`).expect(404)
  })

  it('planı öğünleri, içerikleri ve haftalık adetleriyle taşır; aynı adlı öğün türü ikinci kez açılmaz', async () => {
    const { http } = await signUp()
    await send(http, backup()).expect(200)
    const types = (await http.get('/api/meal-types').query({ includeArchived: 'true' }).expect(200)).body as { id: string; name: string }[]
    expect(new Set(types.map((m) => m.name)).size).toBe(types.length)

    const plans = (await http.get('/api/meal-plans').query({ includeArchived: 'true' }).expect(200)).body as { id: string; title: string; weeklyQuotas: { mealTypeId: string }[] }[]
    expect(plans).toHaveLength(seed.mealPlans.length)
    for (const plan of plans) {
      for (const quota of plan.weeklyQuotas) expect(types.map((m) => m.id)).toContain(quota.mealTypeId)
    }
    const counts = await db.$client.query('select (select count(*)::int from plan_meals) as meals, (select count(*)::int from plan_meal_items) as items')
    expect(counts.rows[0]).toEqual({ meals: seed.planMeals.length, items: seed.planMealItems.length })
  })

  it('aynı yedek yeniden yüklenince kayıtlar çoğalmaz ve sonradan yapılan değişiklikler korunur', async () => {
    const { http } = await signUp()
    await send(http, backup()).expect(200)
    const [client] = (await http.get('/api/clients').expect(200)).body
    await http.put(`/api/clients/${client.id}`).send({ firstName: 'Değişen', lastName: 'Ad', birthDate: null, sex: null, email: null, phone: null, notes: null }).expect(200)
    const planId = (await db.$client.query('select meal_plan_id as id, id as meal from plan_meals limit 1')).rows[0]
    await http.delete(`/api/plan-meals/${planId.meal}`).expect(204)

    expect((await send(http, backup()).expect(200)).body).toEqual({ added: 0, existing: total })
    expect((await http.get(`/api/clients/${client.id}`).expect(200)).body.firstName).toBe('Değişen')
    expect((await db.$client.query('select count(*)::int as n from plan_meals')).rows[0].n).toBe(seed.planMeals.length - 1)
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
    const [food] = seed.foods
    const bad = [
      'yedek değil',
      backup(seed, 99),
      backup({ ...seed, clients: [] }),
      // Veritabanı kuralı: tarif kendisinin malzemesi olamaz.
      backup({ ...seed, recipeIngredients: [{ ...(ingredient ?? { id: 'a1b2c3d4-0000-4000-8000-000000000002', quantity: 1, sortOrder: 0, createdAt: food!.createdAt, updatedAt: food!.updatedAt }), recipeId: food!.id, foodId: food!.id }] }),
    ]
    for (const text of bad) expect((await send(http, text).expect(400)).body.error.code).toBe('validation')
    expect((await http.get('/api/clients').query({ includeArchived: 'true' })).body).toEqual([])
  })
})
