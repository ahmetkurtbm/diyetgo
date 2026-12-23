/** Yapay zekâ ile taslak: gönderilen metin, yanıt denetimi, haklar ve izolasyon. */
import { nutrientsFor, type DraftMeal, type Food } from '@diyetgo/shared'
import Anthropic from '@anthropic-ai/sdk'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCOUNT_HEADER, createApp } from '../app'
import { IDENTITY_HEADER } from '../identity'
import { ownerIdFor } from '../services/account'
import { MONTHLY_LIMIT, MONTHLY_TOTAL, toDraft, type AskAi } from '../services/ai-draft'
import { db, resetDatabase } from '../test/db'
import { sign, TEST_SECRET } from '../test/session'

const answer = (days: number) => ({ days: Array.from({ length: days }, () => ({ meals: [{ meal: 1, items: [{ food: 1, amount: 100 }, { food: 2, amount: 200 }, { food: 999, amount: 50 }] }] })) })
const ask = vi.fn<AskAi>()
const app = createApp(db, { signingSecret: TEST_SECRET, askAi: ask })

beforeEach(async () => {
  await resetDatabase()
  ask.mockReset().mockImplementation(async () => answer(2))
})
afterAll(() => db.$client.end())

async function dietitian(target = app) {
  const user = { authId: randomUUID(), name: 'Naz', email: `${randomUUID()}@example.com` }
  const ownerId = await ownerIdFor(db, user)
  const headers = { [IDENTITY_HEADER]: await sign(user), [ACCOUNT_HEADER]: ownerId }
  // Hesap açılırken eklenen besinlerden bağımsız, bilinen bir liste.
  await db.$client.query('delete from foods where owner_id = $1', [ownerId])
  const foods: string[] = []
  for (let i = 1; i <= 12; i++) {
    const { rows } = await db.$client.query("insert into foods (owner_id, name, base_unit, energy_kcal, protein_g, carbs_g, fat_g) values ($1, $2, 'g', $3, 5, 10, 2) returning id", [ownerId, `Besin ${i} ${ownerId.slice(0, 4)}`, i * 50])
    foods.push(rows[0].id)
  }
  const mealTypeId = (await db.$client.query('select id from meal_types where owner_id = $1 limit 1', [ownerId])).rows[0]?.id ?? (await db.$client.query("insert into meal_types (owner_id, name, sort_order) values ($1, 'Kahvaltı', 1) returning id", [ownerId])).rows[0].id
  const body = { days: 2, energyKcal: 1500, proteinG: 80, carbsG: null, fatG: null, mealTypeIds: [mealTypeId], excludeFoodIds: [] as string[] }
  return { user, ownerId, foods, body, draft: (changes: object = {}) => request(target).post('/api/ai/draft').set(headers).send({ ...body, ...changes }), status: async () => (await request(target).get('/api/ai').set(headers).expect(200)).body }
}

describe('yapay zekâ ile taslak', () => {
  it('yalnızca kendi besinleri ve hedef gider; çıkarılan besin ve danışan bilgisi gitmez', async () => {
    const naz = await dietitian()
    const other = await dietitian()
    await db.$client.query("insert into clients (owner_id, first_name, last_name) values ($1, 'Gizliad', 'Soyad')", [naz.ownerId])
    const { meals } = (await naz.draft({ excludeFoodIds: [naz.foods[2]] }).expect(200)).body as { meals: DraftMeal[] }
    const sent = ask.mock.calls[0]!.join('\n')
    expect(sent).toContain('1500 kcal, protein 80 g')
    expect(sent).toContain(`Besin 1 ${naz.ownerId.slice(0, 4)}`)
    expect(sent).not.toContain(`Besin 3 ${naz.ownerId.slice(0, 4)}`)
    for (const secret of [other.ownerId.slice(0, 4) + ' |', 'Gizliad', naz.user.name + '\n', naz.user.email]) expect(sent).not.toContain(secret)
    expect(meals.map((m) => m.dayNumber)).toEqual([1, 2])
    expect(meals.every((m) => m.items.length === 2 && m.items.every((i) => naz.foods.includes(i.foodId)))).toBe(true)
  })

  it('başka diyetisyenin öğün türü ve geçersiz istek reddedilir, hak düşmez', async () => {
    const [naz, other] = [await dietitian(), await dietitian()]
    await naz.draft({ mealTypeIds: other.body.mealTypeIds }).expect(404)
    for (const bad of [{ energyKcal: 100 }, { days: 9 }, { mealTypeIds: [] }]) await naz.draft(bad).expect(400)
    expect(ask).not.toHaveBeenCalled()
    expect(await naz.status()).toEqual({ enabled: true, remaining: MONTHLY_LIMIT.paid })
  })

  it('aylık hak aynı anda gelen isteklerle aşılamaz; hata olursa hak geri verilir', async () => {
    const naz = await dietitian()
    await db.$client.query("insert into ai_usage select $1, to_char(now() at time zone 'Europe/Istanbul', 'YYYY-MM'), $2::int", [naz.user.authId, MONTHLY_LIMIT.paid - 1])
    ask.mockRejectedValueOnce(new Anthropic.APIConnectionError({ message: 'kapalı' }))
    await naz.draft().expect(500)
    expect((await naz.status()).remaining).toBe(1)
    // Yarım kalan yanıt ücretlenir; hak geri verilmez.
    ask.mockRejectedValueOnce(new Anthropic.AnthropicError('eksik JSON'))
    await naz.draft().expect(500)
    expect((await naz.status()).remaining).toBe(0)
    await db.$client.query('update ai_usage set used = used - 1')
    const statuses = await Promise.all([naz.draft(), naz.draft(), naz.draft()].map(async (r) => (await r).status))
    expect(statuses.sort()).toEqual([200, 409, 409])
  })

  it('denemede hak azdır; toplam sınır dolunca herkese kapanır', async () => {
    const trial = await dietitian(createApp(db, { signingSecret: TEST_SECRET, askAi: ask, plansOpen: true }))
    expect((await trial.status()).remaining).toBe(MONTHLY_LIMIT.trial)
    await db.$client.query("insert into ai_usage select 'baska', to_char(now() at time zone 'Europe/Istanbul', 'YYYY-MM'), $1::int", [MONTHLY_TOTAL])
    await trial.draft().expect(409)
    expect(ask).not.toHaveBeenCalled()
  })

  it('anahtar yoksa kapalıdır', async () => {
    const naz = await dietitian(createApp(db, { signingSecret: TEST_SECRET }))
    expect(await naz.status()).toEqual({ enabled: false, remaining: 0 })
    await naz.draft().expect(409)
  })
})

describe('yanıtın denetimi', () => {
  const food = (id: string, energyKcal: number, portionAmount: number | null = null) => ({ id, energyKcal, proteinG: 1, carbsG: 1, fatG: 1, baseUnit: 'g', portionAmount }) as unknown as Food
  const foods = [food('a', 100), food('b', 200, 50)]
  const input = { days: 1, energyKcal: 1000, mealTypeIds: ['k', 'o'] }

  it('miktarlar hedefe ölçeklenir, porsiyon yarıma yuvarlanır, geçersiz satır atılır', () => {
    const draft = toDraft({ days: [{ meals: [{ meal: 1, items: [{ food: 1, amount: 400 }, { food: 2, amount: 200 }, { food: 7, amount: 10 }, { food: 1, amount: -5 }] }, { meal: 5, items: [{ food: 1, amount: 10 }] }] }] }, input, foods)!
    expect(draft).toEqual([{ dayNumber: 1, mealTypeId: 'k', items: [{ foodId: 'a', quantity: 500 }, { foodId: 'b', quantity: 250 }] }])
    expect(draft[0]!.items.reduce((sum, i) => sum + nutrientsFor(foods.find((f) => f.id === i.foodId)!, i.quantity).energyKcal, 0)).toBe(1000)
  })

  it('eksik gün veya boş gün kabul edilmez', () => {
    expect(toDraft({ days: [] }, input, foods)).toBeNull()
    expect(toDraft({ days: [{ meals: [] }] }, input, foods)).toBeNull()
  })
})
