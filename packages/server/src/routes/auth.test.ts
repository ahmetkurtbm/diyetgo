/** Kimlik doğrulama ve diyetisyenler arası veri izolasyonu. */
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../app'
import { db, resetDatabase } from '../test/db'
import { client, sign, signUp } from '../test/session'

beforeEach(resetDatabase)
afterAll(() => db.$client.end())

const clientBody = { firstName: 'Gizli', lastName: 'Danışan', birthDate: null, sex: null, email: null, phone: null, notes: null }
const foodBody = {
  name: 'Gizli besin',
  brand: null,
  baseUnit: 'g',
  energyKcal: 100,
  proteinG: 5,
  carbsG: 10,
  fatG: 2,
  portionLabel: null,
  portionAmount: null,
  source: null,
  isSample: false,
  cookingMethod: null,
  recipeYieldG: null,
}
const at = (time: string) => `2031-05-12T${time}:00.000Z`

describe('kimlik', () => {
  it('kimliksiz istek veri uçlarına erişemez; sağlık kontrolü açıktır', async () => {
    expect((await client().get('/api/clients').expect(403)).body.error.code).toBe('forbidden')
    await client().post('/api/clients').send(clientBody).expect(403)
    await client().get('/api/health').expect(200)
  })

  it('gate dışından gelen, eskimiş veya başka proje için imzalanmış kimliği reddeder', async () => {
    const { user } = await signUp()
    for (const bad of [
      await sign(user, { secret: 'baska-bir-anahtar-0123456789abcdefghij' }),
      await sign(user, { audience: 'web' }),
      await sign(user, { issuer: 'web' }),
      await sign(user, { age: 120 }),
      `${await sign(user)}x`,
    ]) {
      await client(bad).get('/api/clients').expect(403)
    }
    await client(await sign(user)).get('/api/clients').expect(200)
  })

  it('gate üzerinden gelen ama giriş yapmamış ziyaretçiye giriş gerektiğini söyler', async () => {
    expect((await client(await sign(null)).get('/api/clients').expect(401)).body.error.code).toBe('unauthorized')
  })

  it('ilk girişte hesap bir kez açılır ve varsayılan öğün türleriyle başlar', async () => {
    const user = { authId: 'yeni-hesap', name: 'Yeni Diyetisyen', email: 'yeni@example.com' }
    const identity = await sign(user)
    const responses = await Promise.all(Array.from({ length: 6 }, () => client(identity).get('/api/meal-types')))
    for (const res of responses) expect(res.status).toBe(200)
    expect((await client(identity).get('/api/meal-types')).body).toHaveLength(5)
    expect((await client(identity).get('/api/me').expect(200)).body).toEqual({ name: user.name, email: user.email, canSignOut: true })
  })

  it("auth'ta adı veya e-postası değişen diyetisyen aynı kayıtları görmeye devam eder", async () => {
    const owner = await signUp()
    await owner.http.post('/api/clients').send(clientBody).expect(201)
    const renamed = client(await sign({ ...owner.user, name: 'Yeni Ad', email: 'yeni-adres@example.com' }))
    expect((await renamed.get('/api/clients').expect(200)).body).toHaveLength(1)
    expect((await db.$client.query('select name, email from users where id = $1', [owner.userId])).rows).toEqual([{ name: 'Yeni Ad', email: 'yeni-adres@example.com' }])
  })

  it('yanıtlarda sahip kimliği bulunmaz', async () => {
    const { http } = await signUp()
    expect((await http.post('/api/clients').send(clientBody).expect(201)).body).not.toHaveProperty('ownerId')
  })

  it('anahtarsız yerel API yalnızca bu makineden kullanılabilir', async () => {
    const local = createApp(db, { signingSecret: undefined })
    expect((await request(local).get('/api/me').expect(200)).body).toMatchObject({ canSignOut: false })
    await request(local).post('/api/clients').set('Origin', 'http://localhost:5173').send(clientBody).expect(201)
    await request(local).get('/api/clients').set('Host', 'evil.example').expect(403)
    await request(local).post('/api/clients').set('Origin', 'https://evil.example').send(clientBody).expect(403)
  })
})

describe('diyetisyenler arası izolasyon', () => {
  async function seedOwner() {
    const owner = await signUp('Birinci Diyetisyen')
    const { http } = owner
    const danisan = (await http.post('/api/clients').send(clientBody).expect(201)).body
    const food = (await http.post('/api/foods').send(foodBody).expect(201)).body
    const mealType = (await http.post('/api/meal-types').send({ name: 'Özel öğün', sortOrder: 1 }).expect(201)).body
    const plan = (await http.post('/api/meal-plans').send({ clientId: danisan.id, title: 'Plan', startDate: '2031-05-01', endDate: null, notes: null, kind: 'daily', weeklyQuotas: [] }).expect(201)).body
    const meal = (await http.post('/api/plan-meals').send({ mealPlanId: plan.id, dayNumber: 1, mealTypeId: mealType.id, time: null, notes: null }).expect(201)).body
    const item = (await http.post('/api/plan-meal-items').send({ planMealId: meal.id, foodId: food.id, quantity: 100, sortOrder: 0, notes: null }).expect(201)).body
    const measurement = (
      await http
        .post('/api/measurements')
        .send({ clientId: danisan.id, measuredOn: '2031-05-01', weightKg: 70, heightCm: null, waistCm: null, hipCm: null, thighCm: null, bodyFatPct: null, notes: null })
        .expect(201)
    ).body
    const appointment = (await http.post('/api/appointments').send({ clientId: danisan.id, startsAt: at('09:00'), endsAt: at('09:30'), status: 'scheduled', notes: null }).expect(201)).body
    const goal = (
      await http
        .post('/api/goals')
        .send({ clientId: danisan.id, validFrom: '2031-01-01', validTo: null, energyKcal: 1800, proteinG: 90, carbsG: 200, fatG: 60, method: 'manual', activityFactor: null, notes: null })
        .expect(201)
    ).body.goal
    const medication = (
      await http.post('/api/medications').send({ clientId: danisan.id, name: 'Gizli ilaç', dose: null, frequency: null, startedOn: null, endedOn: null, notes: null }).expect(201)
    ).body
    const condition = (await http.post('/api/conditions').send({ clientId: danisan.id, name: 'Gizli durum', diagnosedOn: null, notes: null }).expect(201)).body
    const recommendation = (await http.post('/api/recommendations').send({ clientId: danisan.id, givenOn: '2031-05-01', text: 'Gizli öneri' }).expect(201)).body
    return { danisan, food, mealType, plan, meal, item, measurement, appointment, goal, medication, condition, recommendation }
  }

  it('hesap silinince tüm kayıtları gider, başka diyetisyenin kayıtları kalır', async () => {
    const a = await seedOwner()
    const owner = await signUp('Silinecek Diyetisyen')
    const other = await signUp('Kalan Diyetisyen')
    const otherClient = (await other.http.post('/api/clients').send(clientBody).expect(201)).body
    // Silinecek hesabın da kayıtları olsun: danışan, plan, tarif.
    const own = (await owner.http.post('/api/clients').send(clientBody).expect(201)).body
    const ownFood = (await owner.http.post('/api/foods').send(foodBody).expect(201)).body
    const recipe = (await owner.http.post('/api/foods').send({ ...foodBody, name: 'Tarif', recipeYieldG: 200 }).expect(201)).body
    await owner.http.put(`/api/foods/${recipe.id}/ingredients`).send([{ foodId: ownFood.id, quantity: 100 }]).expect(200)
    await owner.http.post('/api/meal-plans').send({ clientId: own.id, title: 'P', startDate: '2031-05-01', endDate: null, notes: null, kind: 'daily', weeklyQuotas: [] }).expect(201)
    await owner.http.post('/api/appointments').send({ clientId: own.id, startsAt: at('10:00'), endsAt: at('10:30'), status: 'scheduled', notes: null }).expect(201)

    await owner.http.delete('/api/account').expect(204)
    // Yeniden girince boş bir hesap açılır.
    expect((await owner.http.get('/api/clients').expect(200)).body).toEqual([])
    for (const table of ['clients', 'foods', 'meal_types', 'meal_plans', 'appointments', 'recipe_ingredients']) {
      const owned = table === 'recipe_ingredients'
        ? await db.$client.query(`select count(*)::int as n from recipe_ingredients where recipe_id = $1`, [recipe.id])
        : await db.$client.query(`select count(*)::int as n from ${table} where owner_id = $1`, [owner.userId])
      expect(owned.rows[0].n).toBe(0)
    }
    // Diğer diyetisyenlerin kayıtları yerinde.
    expect((await other.http.get('/api/clients').expect(200)).body.map((c: { id: string }) => c.id)).toEqual([otherClient.id])
    expect((await db.$client.query('select count(*)::int as n from clients where id = $1', [a.danisan.id])).rows[0].n).toBe(1)
  })

  it('yanıtlar önbelleğe alınmaz', async () => {
    const { http } = await signUp()
    const list = await http.get('/api/clients').expect(200)
    expect(list.headers['cache-control']).toBe('no-store')
    expect(list.headers['x-content-type-options']).toBe('nosniff')
    expect(list.headers['x-powered-by']).toBeUndefined()
  })

  it('başka diyetisyenin kayıtlarını listelemez', async () => {
    await seedOwner()
    const { http } = await signUp('İkinci Diyetisyen')
    expect((await http.get('/api/clients').query({ includeArchived: 'true' })).body).toEqual([])
    expect((await http.get('/api/foods').query({ includeArchived: 'true' })).body).toEqual([])
    expect((await http.get('/api/meal-plans').query({ includeArchived: 'true' })).body).toEqual([])
    expect((await http.get('/api/appointments')).body).toEqual([])
    expect((await http.get('/api/meal-types')).body.map((t: { name: string }) => t.name)).not.toContain('Özel öğün')
  })

  it('başka diyetisyenin kaydını okuyamaz, değiştiremez, silemez (kayıt yokmuş gibi 404)', async () => {
    const a = await seedOwner()
    const { http } = await signUp('İkinci Diyetisyen')

    await http.get(`/api/clients/${a.danisan.id}`).expect(404)
    await http.put(`/api/clients/${a.danisan.id}`).send(clientBody).expect(404)
    await http.put(`/api/clients/${a.danisan.id}/archived`).send({ archived: true }).expect(404)
    await http.delete(`/api/clients/${a.danisan.id}`).expect(404)
    expect((await http.get(`/api/clients/${a.danisan.id}/measurements`).expect(200)).body).toEqual([])
    expect((await http.get(`/api/clients/${a.danisan.id}/goals`).expect(200)).body).toEqual([])

    await http.get(`/api/foods/${a.food.id}`).expect(404)
    await http.put(`/api/foods/${a.food.id}`).send(foodBody).expect(404)
    await http.delete(`/api/foods/${a.food.id}`).expect(404)
    expect((await http.get(`/api/foods/${a.food.id}/plan-count`).expect(200)).body).toEqual({ count: 0 })
    await http.put(`/api/meal-types/${a.mealType.id}`).send({ name: 'Ele geçirildi', sortOrder: 1 }).expect(404)
    await http.delete(`/api/meal-types/${a.mealType.id}`).expect(404)

    await http.get(`/api/meal-plans/${a.plan.id}`).expect(404)
    await http.put(`/api/meal-plans/${a.plan.id}/archived`).send({ archived: true }).expect(404)
    await http.post(`/api/meal-plans/${a.plan.id}/copy`).send({ clientId: a.danisan.id, startDate: '2031-06-01', title: 'Kopya' }).expect(404)
    await http.delete(`/api/meal-plans/${a.plan.id}`).expect(404)
    await http.put(`/api/plan-meals/${a.meal.id}`).send({ mealPlanId: a.plan.id, dayNumber: 2, mealTypeId: a.mealType.id, time: null, notes: null }).expect(404)
    await http.delete(`/api/plan-meals/${a.meal.id}`).expect(404)
    await http.put(`/api/plan-meal-items/${a.item.id}`).send({ planMealId: a.meal.id, foodId: a.food.id, quantity: 1, sortOrder: 0, notes: null }).expect(404)
    await http.delete(`/api/plan-meal-items/${a.item.id}`).expect(404)

    await http.put(`/api/measurements/${a.measurement.id}`).send({ ...a.measurement, weightKg: 1 }).expect(404)
    await http.delete(`/api/measurements/${a.measurement.id}`).expect(404)
    await http.post(`/api/appointments/${a.appointment.id}/cancel`).send({}).expect(404)
    await http.delete(`/api/appointments/${a.appointment.id}`).expect(404)
    await http.delete(`/api/goals/${a.goal.id}`).expect(404)

    for (const resource of ['medications', 'conditions', 'recommendations'] as const) {
      expect((await http.get(`/api/clients/${a.danisan.id}/${resource}`).expect(200)).body).toEqual([])
    }
    await http.put(`/api/medications/${a.medication.id}`).send({ ...a.medication, name: 'Ele geçirildi' }).expect(404)
    await http.delete(`/api/medications/${a.medication.id}`).expect(404)
    await http.put(`/api/conditions/${a.condition.id}`).send({ clientId: a.danisan.id, name: 'X', diagnosedOn: null, notes: null }).expect(404)
    await http.delete(`/api/conditions/${a.condition.id}`).expect(404)
    await http.put(`/api/recommendations/${a.recommendation.id}`).send({ clientId: a.danisan.id, givenOn: '2031-05-01', text: 'X' }).expect(404)
    await http.delete(`/api/recommendations/${a.recommendation.id}`).expect(404)
  })

  it('başka diyetisyenin danışanına, planına veya besinine bağlı kayıt oluşturamaz', async () => {
    const a = await seedOwner()
    const b = await signUp('İkinci Diyetisyen')
    const http = b.http

    await http
      .post('/api/measurements')
      .send({ clientId: a.danisan.id, measuredOn: '2031-05-02', weightKg: 1, heightCm: null, waistCm: null, hipCm: null, thighCm: null, bodyFatPct: null, notes: null })
      .expect(404)
    await http.post('/api/meal-plans').send({ clientId: a.danisan.id, title: 'X', startDate: '2031-05-01', endDate: null, notes: null, kind: 'daily', weeklyQuotas: [] }).expect(404)
    await http.post('/api/appointments').send({ clientId: a.danisan.id, startsAt: at('11:00'), endsAt: at('11:30'), status: 'scheduled', notes: null }).expect(404)
    await http
      .post('/api/goals')
      .send({ clientId: a.danisan.id, validFrom: '2031-01-01', validTo: null, energyKcal: 1, proteinG: 1, carbsG: 1, fatG: 1, method: 'manual', activityFactor: null, notes: null })
      .expect(404)
    await http.post('/api/medications').send({ clientId: a.danisan.id, name: 'X', dose: null, frequency: null, startedOn: null, endedOn: null, notes: null }).expect(404)
    await http.post('/api/conditions').send({ clientId: a.danisan.id, name: 'X', diagnosedOn: null, notes: null }).expect(404)
    await http.post('/api/recommendations').send({ clientId: a.danisan.id, givenOn: '2031-05-01', text: 'X' }).expect(404)
    // Kendi kaydını başkasının danışanına taşıyamaz.
    const own = (await http.post('/api/clients').send(clientBody).expect(201)).body
    const ownNote = (await http.post('/api/recommendations').send({ clientId: own.id, givenOn: '2031-05-01', text: 'Benim' }).expect(201)).body
    await http.put(`/api/recommendations/${ownNote.id}`).send({ clientId: a.danisan.id, givenOn: '2031-05-01', text: 'Taşı' }).expect(404)
    await http.post('/api/plan-meals').send({ mealPlanId: a.plan.id, dayNumber: 2, mealTypeId: a.mealType.id, time: null, notes: null }).expect(404)
    await http.post('/api/plan-meal-items').send({ planMealId: a.meal.id, foodId: a.food.id, quantity: 1, sortOrder: 0, notes: null }).expect(404)

    // Kendi planına başkasının besinini veya öğün türünü ekleyemez.
    const ownPlan = (await http.post('/api/meal-plans').send({ clientId: own.id, title: 'B', startDate: '2031-05-01', endDate: null, notes: null, kind: 'daily', weeklyQuotas: [] }).expect(201)).body
    await http.post('/api/plan-meals').send({ mealPlanId: ownPlan.id, dayNumber: 1, mealTypeId: a.mealType.id, time: null, notes: null }).expect(404)
    const ownType = (await http.get('/api/meal-types').expect(200)).body[0]
    const ownMeal = (await http.post('/api/plan-meals').send({ mealPlanId: ownPlan.id, dayNumber: 1, mealTypeId: ownType.id, time: null, notes: null }).expect(201)).body
    await http.post('/api/plan-meal-items').send({ planMealId: ownMeal.id, foodId: a.food.id, quantity: 1, sortOrder: 0, notes: null }).expect(404)
    // Seçenekli planın haftalık adetlerinde başkasının öğün türü kullanılamaz.
    await http.post('/api/meal-plans').send({ clientId: own.id, title: 'S', startDate: '2031-05-01', endDate: null, notes: null, kind: 'options', weeklyQuotas: [{ mealTypeId: a.mealType.id, perWeek: 3 }] }).expect(404)
    await http.put(`/api/meal-plans/${ownPlan.id}`).send({ clientId: own.id, title: 'B', startDate: '2031-05-01', endDate: null, notes: null, kind: 'options', weeklyQuotas: [{ mealTypeId: a.mealType.id, perWeek: 3 }] }).expect(404)
    // Başkasının öğününü kendi planına, kendi öğününü başkasının öğün türüne kopyalayamaz.
    await http.post(`/api/meal-plans/${ownPlan.id}/copy-meals`).send({ mealIds: [a.meal.id], targets: [{ dayNumber: 2, mealTypeId: null }] }).expect(404)
    await http.post(`/api/meal-plans/${a.plan.id}/copy-meals`).send({ mealIds: [a.meal.id], targets: [{ dayNumber: 2, mealTypeId: null }] }).expect(404)
    await http.post(`/api/meal-plans/${ownPlan.id}/copy-meals`).send({ mealIds: [ownMeal.id], targets: [{ dayNumber: 2, mealTypeId: a.mealType.id }] }).expect(404)
    await http.post(`/api/meal-plans/${ownPlan.id}/copy`).send({ clientId: a.danisan.id, startDate: '2031-06-01', title: 'Kopya' }).expect(404)
  })

  it('başka diyetisyenin tarif malzemelerini göremez, değiştiremez ve kendi tarifinde kullanamaz', async () => {
    const owner = await signUp('Birinci Diyetisyen')
    const food = (await owner.http.post('/api/foods').send(foodBody).expect(201)).body
    const recipe = (await owner.http.post('/api/foods').send({ ...foodBody, name: 'Gizli tarif', recipeYieldG: 200 }).expect(201)).body
    await owner.http.put(`/api/foods/${recipe.id}/ingredients`).send([{ foodId: food.id, quantity: 100 }]).expect(200)

    const { http } = await signUp('İkinci Diyetisyen')
    expect((await http.get('/api/foods/ingredients').expect(200)).body).toEqual([])
    await http.put(`/api/foods/${recipe.id}/ingredients`).send([]).expect(404)
    const own = (await http.post('/api/foods').send({ ...foodBody, name: 'Benim tarifim', recipeYieldG: 200 }).expect(201)).body
    await http.put(`/api/foods/${own.id}/ingredients`).send([{ foodId: food.id, quantity: 10 }]).expect(404)
    expect((await owner.http.get('/api/foods/ingredients').expect(200)).body).toHaveLength(1)
  })

  it('takvimler ayrıdır: aynı saatte iki diyetisyenin randevusu çakışmaz; öğün türü adları diyetisyen başına benzersizdir', async () => {
    await seedOwner()
    const { http } = await signUp('İkinci Diyetisyen')
    const own = (await http.post('/api/clients').send(clientBody).expect(201)).body
    await http.post('/api/appointments').send({ clientId: own.id, startsAt: at('09:00'), endsAt: at('09:30'), status: 'scheduled', notes: null }).expect(201)
    await http.post('/api/meal-types').send({ name: 'Özel öğün', sortOrder: 1 }).expect(201)
  })
})
