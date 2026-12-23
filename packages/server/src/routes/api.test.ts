/** Sözleşme testlerinin kapsamadığı, yalnızca HTTP API'ye özgü davranışlar. */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { clients, foods, mealPlans, mealTypes, recipeIngredients } from '../db/schema'
import { db, resetDatabase } from '../test/db'
import { signUp, type client } from '../test/session'

let http: ReturnType<typeof client>
let ownerId: string

beforeEach(async () => {
  await resetDatabase()
  ;({ http, userId: ownerId } = await signUp())
})
afterAll(() => db.$client.end())

async function createClientRow() {
  const [row] = await db.insert(clients).values({ ownerId, firstName: 'Eşzamanlı', lastName: 'Test' }).returning()
  return row!
}

describe('sorgu parametreleri', () => {
  it('geçersiz zaman aralığını ve randevu durumunu reddeder', async () => {
    const badFrom = await http.get('/api/appointments').query({ from: '2031-05-12' }).expect(400)
    expect(badFrom.body.error.fieldErrors).toHaveProperty('from')
    await http.get('/api/appointments').query({ status: 'unknown' }).expect(400)
  })

  it('geçersiz kimlikle filtrelemede demo modu gibi boş sonuç döndürür', async () => {
    expect((await http.get('/api/meal-plans').query({ clientId: 'abc' }).expect(200)).body).toEqual([])
    expect((await http.get('/api/appointments').query({ clientId: 'abc' }).expect(200)).body).toEqual([])
    expect((await http.get('/api/clients/abc/measurements').expect(200)).body).toEqual([])
    expect((await http.get('/api/foods/abc/plan-count').expect(200)).body).toEqual({ count: 0 })
  })

  it('çok büyük istek gövdesini doğrulama hatası olarak yanıtlar', async () => {
    const res = await http.post('/api/clients').send({ notes: 'x'.repeat(200_000) }).expect(400)
    expect(res.body.error.code).toBe('validation')
  })
})

describe('sunucu günlüğü', () => {
  it('veritabanı hatasında danışan bilgisi yazılmaz', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      // PostgreSQL metinde NUL karakterini kabul etmez.
      const body = { firstName: 'GizliAd\u0000', lastName: 'GizliSoyad', birthDate: null, sex: null, phone: null, email: null, notes: null }
      const res = await http.post('/api/clients').send(body)
      expect(res.status).toBe(500)
      const written = JSON.stringify(log.mock.calls)
      expect(written).toContain('22021')
      expect(written).not.toContain('Gizli')
    } finally {
      log.mockRestore()
    }
  })
})

describe('eşzamanlı istekler', () => {
  it('tarifin malzemeleri eşzamanlı kayıtlarda ikiye katlanmaz', async () => {
    const food = { baseUnit: 'g' as const, energyKcal: 100, proteinG: 1, carbsG: 1, fatG: 1 }
    const [oats, recipe] = await db
      .insert(foods)
      .values([{ ...food, name: 'Yulaf', ownerId }, { ...food, name: 'Lapa', recipeYieldG: 100, ownerId }])
      .returning()
    const body = [{ foodId: oats!.id, quantity: 50 }]
    const responses = await Promise.all(Array.from({ length: 5 }, () => http.put(`/api/foods/${recipe!.id}/ingredients`).send(body)))
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200])
    expect(await db.select().from(recipeIngredients)).toHaveLength(1)
  })

  it('aynı saate gelen eşzamanlı randevulardan yalnızca biri kaydedilir', async () => {
    const client = await createClientRow()
    const body = { clientId: client.id, startsAt: '2031-05-12T09:00:00.000Z', endsAt: '2031-05-12T09:30:00.000Z', status: 'scheduled', notes: null }
    const responses = await Promise.all(Array.from({ length: 5 }, () => http.post('/api/appointments').send(body)))
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409])
  })

  it('aynı ada sahip eşzamanlı öğün türlerinden yalnızca biri eklenir', async () => {
    const responses = await Promise.all(Array.from({ length: 3 }, () => http.post('/api/meal-types').send({ name: 'Kuşluk', sortOrder: 1 })))
    expect(responses.map((r) => r.status).sort()).toEqual([201, 400, 400])
  })

  it('veritabanı benzersizlik ihlalini conflict olarak yanıtlar', async () => {
    const client = await createClientRow()
    const [plan] = await db.insert(mealPlans).values({ ownerId, clientId: client.id, title: 'Plan', startDate: '2031-05-01' }).returning()
    const [type] = await db.insert(mealTypes).values({ ownerId, name: 'Ara', sortOrder: 1 }).returning()
    const meal = { mealPlanId: plan!.id, dayNumber: 1, mealTypeId: type!.id, time: null, notes: null }
    const responses = await Promise.all(Array.from({ length: 4 }, () => http.post('/api/plan-meals').send(meal)))
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409, 409])
  })

  it('aynı danışana eşzamanlı açık hedeflerden yalnızca biri eklenir', async () => {
    const client = await createClientRow()
    const body = {
      clientId: client.id,
      validFrom: '2031-01-01',
      validTo: null,
      energyKcal: 1800,
      proteinG: 90,
      carbsG: 200,
      fatG: 60,
      method: 'manual',
      activityFactor: null,
      notes: null,
    }
    const responses = await Promise.all(Array.from({ length: 3 }, () => http.post('/api/goals').send(body)))
    expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409])
  })
})
