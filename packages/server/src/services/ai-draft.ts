/**
 * Yapay zekâ ile beslenme listesi taslağı.
 *
 * Yapay zekâya yalnızca hedef, öğün adları ve diyetisyenin besin listesi gider; danışana ait hiçbir bilgi
 * ve serbest metin gitmez. Yanıt yalnızca listedeki besinleri seçer; enerji burada besin kayıtlarından
 * hesaplanır ve miktarlar hedefe göre ölçeklenir. Taslak kaydedilmez: diyetisyen inceleyip plana ekler.
 */
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { canAddFoodToMeal, draftRequestSchema, nutrientsFor, resolveRecipeFoods, type DraftMeal, type DraftRequest, type Food } from '@diyetgo/shared'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client'
import { aiUsage, foods as foodsTable, mealTypes, recipeIngredients } from '../db/schema'
import { ApiError, parse } from '../errors'
import { toRecord } from './records'

export const MONTHLY_LIMIT = { trial: 5, paid: 20 } as const
/** Bütün hesapların aylık toplamı. Çok sayıda deneme hesabı açılarak fatura büyütülemesin. */
export const MONTHLY_TOTAL = 300
const MODEL = 'claude-opus-5-6'
const TIMEOUT_MS = 100_000
const MAX_FOODS = 500
const MIN_FOODS = 10

const answerSchema = z.object({
  days: z.array(z.object({ meals: z.array(z.object({ meal: z.number(), items: z.array(z.object({ food: z.number(), amount: z.number() })) })) })),
})
type Answer = z.infer<typeof answerSchema>
/** Yapay zekâ çağrısı; testlerde yerine sahtesi verilir. Kullanılabilir yanıt yoksa `null`. */
export type AskAi = (system: string, prompt: string) => Promise<Answer | null>

export function createAskAi(apiKey: string): AskAi {
  // Zaman aşımında yeniden denenirse süre işlevin sınırını aşar.
  const client = new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: 0 })
  return async (system, prompt) => {
    const response = await client.messages.parse({
      model: MODEL,
      max_tokens: 16_000,
      system,
      messages: [{ role: 'user', content: prompt }],
      output_config: { effort: 'low', format: zodOutputFormat(answerSchema) },
    })
    return response.stop_reason === 'end_turn' ? response.parsed_output : null
  }
}

const SYSTEM = `Türkiye'deki bir diyetisyene beslenme listesi taslağı hazırlıyorsun. Diyetisyen taslağı inceleyip düzeltecek.
Kurallar:
- Yalnızca verilen besin listesini kullan; besini numarasıyla (food), miktarı listedeki birimle (amount, g veya ml) yaz.
- Her günde verilen öğünlerin hepsi bir kez bulunsun; öğünü numarasıyla (meal) yaz.
- Türk mutfağına ve öğüne uygun, birlikte yenen besinler seç. Ara öğün hafif olsun.
- Porsiyonu verilen besinde porsiyonun katlarını veya yarısını kullan. Pişmemiş hâli tek başına yenmeyen besini seçme.
- Günlük enerji ve makrolar hedefe yakın olsun. Günler birbirinin aynısı olmasın.`

const month = sql<string>`to_char(now() at time zone 'Europe/Istanbul', 'YYYY-MM')`

export async function draftsUsed(db: Db, authId: string): Promise<number> {
  const [row] = await db.select({ used: aiUsage.used }).from(aiUsage).where(and(eq(aiUsage.authId, authId), eq(aiUsage.month, month)))
  return row?.used ?? 0
}

/** Hakkı çağrıdan önce düşer; aynı anda gelen istekler sınırı aşamaz. */
async function reserve(db: Db, authId: string, limit: number): Promise<void> {
  const [total] = await db.select({ used: sql<number>`coalesce(sum(${aiUsage.used}), 0)::int` }).from(aiUsage).where(eq(aiUsage.month, month))
  if (total!.used >= MONTHLY_TOTAL) throw new ApiError('restricted', 'Yapay zekâ bu ay yoğun kullanıldı ve geçici olarak kapandı. Listeyi elle hazırlayabilirsiniz.')
  const reserved = await db
    .insert(aiUsage)
    .values({ authId, month, used: 1 })
    .onConflictDoUpdate({ target: [aiUsage.authId, aiUsage.month], set: { used: sql`${aiUsage.used} + 1` }, setWhere: sql`${aiUsage.used} < ${limit}` })
    .returning({ used: aiUsage.used })
  if (reserved.length === 0) throw new ApiError('restricted', `Bu ayki ${limit} taslak hakkınız doldu. Hakkınız ay başında yenilenir.`)
}

const release = (db: Db, authId: string) =>
  db
    .update(aiUsage)
    .set({ used: sql`greatest(${aiUsage.used} - 1, 0)` })
    .where(and(eq(aiUsage.authId, authId), eq(aiUsage.month, month)))

const energyOf = (items: { food: Food; quantity: number }[]) => items.reduce((sum, i) => sum + nutrientsFor(i.food, i.quantity).energyKcal, 0)

/** Porsiyonu olan besin yarım porsiyona, diğerleri 5 birime yuvarlanır. */
function roundAmount(food: Food, quantity: number): number {
  const step = food.portionAmount ? food.portionAmount / 2 : quantity < 20 ? 1 : 5
  return Math.round(Math.max(1, Math.round(quantity / step)) * step * 10) / 10
}

/** Yanıtı denetler, geçersiz satırları atar ve her günün miktarlarını enerji hedefine göre ölçekler. */
export function toDraft(answer: Answer, { days, energyKcal, mealTypeIds }: Pick<DraftRequest, 'days' | 'energyKcal' | 'mealTypeIds'>, foods: Food[]): DraftMeal[] | null {
  if (answer.days.length < days) return null
  const draft: DraftMeal[] = []
  for (const [index, day] of answer.days.slice(0, days).entries()) {
    const meals = new Map<string, Map<string, { food: Food; quantity: number }>>()
    for (const { meal, items } of day.meals) {
      const mealTypeId = mealTypeIds[meal - 1]
      if (!mealTypeId) continue
      const chosen = meals.get(mealTypeId) ?? new Map<string, { food: Food; quantity: number }>()
      for (const item of items) {
        const food = foods[item.food - 1]
        if (!food || !(item.amount > 0 && item.amount <= 2000)) continue
        chosen.set(food.id, { food, quantity: (chosen.get(food.id)?.quantity ?? 0) + item.amount })
      }
      if (chosen.size > 0) meals.set(mealTypeId, chosen)
    }
    const total = energyOf([...meals.values()].flatMap((m) => [...m.values()]))
    if (total <= 0) return null
    const factor = Math.min(1.6, Math.max(0.6, energyKcal / total))
    for (const mealTypeId of mealTypeIds) {
      const chosen = meals.get(mealTypeId)
      if (chosen) draft.push({ dayNumber: index + 1, mealTypeId, items: [...chosen.values()].map(({ food, quantity }) => ({ foodId: food.id, quantity: roundAmount(food, quantity * factor) })) })
    }
  }
  return draft
}

export async function draftPlan(db: Db, ask: AskAi, { ownerId, authId, limit }: { ownerId: string; authId: string; limit: number }, body: unknown): Promise<DraftMeal[]> {
  const input = parse(draftRequestSchema, body)
  const types = await db.select({ id: mealTypes.id, name: mealTypes.name }).from(mealTypes).where(and(eq(mealTypes.ownerId, ownerId), inArray(mealTypes.id, input.mealTypeIds), isNull(mealTypes.archivedAt)))
  const names = input.mealTypeIds.map((id) => types.find((type) => type.id === id)?.name)
  if (names.includes(undefined) || new Set(input.mealTypeIds).size !== names.length) throw new ApiError('not_found', 'Öğün türü bulunamadı.')

  const records = (await db.select().from(foodsTable).where(eq(foodsTable.ownerId, ownerId))).map(toRecord) as unknown as Food[]
  const ingredients = (await db.select().from(recipeIngredients).where(eq(recipeIngredients.ownerId, ownerId))).map(toRecord) as unknown as Parameters<typeof resolveRecipeFoods>[1]
  const excluded = new Set(input.excludeFoodIds)
  const foods = [...resolveRecipeFoods(records, ingredients).values()].filter((f) => canAddFoodToMeal(f) && f.baseUnit !== 'exchange' && f.energyKcal > 0 && !excluded.has(f.id)).slice(0, MAX_FOODS)
  if (foods.length < MIN_FOODS) throw new ApiError('restricted', `Taslak için listenizde en az ${MIN_FOODS} besin olmalı.`)

  const n = (value: number) => Math.round(value * 10) / 10
  const goals = [`${input.energyKcal} kcal`, ...([['protein', input.proteinG], ['karbonhidrat', input.carbsG], ['yağ', input.fatG]] as const).flatMap(([name, g]) => (g === null ? [] : [`${name} ${g} g`]))]
  const prompt = [
    `Gün sayısı: ${input.days}`,
    `Günlük hedef: ${goals.join(', ')}`,
    `Öğünler:\n${names.map((name, i) => `${i + 1}. ${name}`).join('\n')}`,
    `Besinler (numara | ad | birim | 100 birimde kcal, protein, karbonhidrat, yağ | porsiyon):\n${foods
      .map((f, i) => `${i + 1} | ${f.name} | ${f.baseUnit} | ${n(f.energyKcal)}, ${n(f.proteinG)}, ${n(f.carbsG)}, ${n(f.fatG)} | ${f.portionLabel ? `${f.portionLabel} = ${f.portionAmount}` : '-'}`)
      .join('\n')}`,
  ].join('\n\n')

  await reserve(db, authId, limit)
  let answer: Answer | null
  try {
    answer = await ask(SYSTEM, prompt)
  } catch (error) {
    // Hak yalnızca çağrının ücretlenmediği kesinse geri verilir. Zaman aşımı ve yarım kalan yanıt ücretlenebilir.
    const free = error instanceof Anthropic.APIError && !(error instanceof Anthropic.APIConnectionTimeoutError)
    if (free) await release(db, authId)
    console.error('Yapay zekâ yanıt vermedi:', error instanceof Anthropic.APIError ? `${error.status ?? ''} ${error.name}` : error instanceof Error ? error.name : 'bilinmeyen hata')
    throw new ApiError('internal', 'Yapay zekâ şu anda yanıt vermiyor. Birkaç dakika sonra yeniden deneyin.')
  }
  const draft = answer && toDraft(answer, input, foods)
  if (!draft) throw new ApiError('internal', 'Uygun bir taslak çıkmadı. Yeniden deneyin.')
  return draft
}
