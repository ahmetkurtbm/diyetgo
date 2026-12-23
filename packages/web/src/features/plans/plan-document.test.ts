import { dayTotals, mealTotals, resolveRecipeFoods } from '@diyetgo/shared'
import { createSeedData } from '@diyetgo/shared/seed'
import { describe, expect, it } from 'vitest'
import { formatNumber } from '../../lib/format'
import { buildPlanDocument, type PlanDocumentOptions } from './plan-document'

const seed = createSeedData('2026-03-10')
const foodsById = resolveRecipeFoods(seed.foods, seed.recipeIngredients)
const food = (name: string) => seed.foods.find((f) => f.name === name)!

function build(planIndex: number, options: PlanDocumentOptions = {}, change: { notes?: string | null; kind?: 'daily' | 'options' | 'text' } = {}) {
  const plan = { ...seed.mealPlans[planIndex]!, ...change }
  const client = seed.clients.find((c) => c.id === plan.clientId)!
  const meals = seed.planMeals.filter((m) => m.mealPlanId === plan.id)
  return { plan, meals, doc: buildPlanDocument(plan, client, meals, seed.mealTypes, '', { items: seed.planMealItems, foodsById, ...options }) }
}

const daily = seed.mealPlans.findIndex((p) => p.kind === 'daily')
const options = seed.mealPlans.findIndex((p) => p.kind === 'options')
const lines = (doc: ReturnType<typeof build>['doc']) => doc.days.flatMap((d) => d.meals.flatMap((m) => m.lines))

describe('buildPlanDocument: gün gün menü', () => {
  it('her besini miktarı, birimi ve porsiyon karşılığıyla yazar', () => {
    const meals = seed.planMeals.filter((m) => m.mealPlanId === seed.mealPlans[daily]!.id)
    const first = meals[0]!
    const egg = food('Yumurta')
    const items = [
      { ...seed.planMealItems[0]!, id: 'a', planMealId: first.id, foodId: egg.id, quantity: egg.portionAmount! * 2 },
      { ...seed.planMealItems[0]!, id: 'b', planMealId: first.id, foodId: food('Ekmek değişimi').id, quantity: 2 },
    ]
    const { doc } = build(daily, { items })
    expect(lines(doc)).toEqual([`Yumurta: ${formatNumber(egg.portionAmount! * 2)} g (≈ 2 adet)`, 'Ekmek değişimi: 2 değişim'])
  })

  it('tarifi adıyla yazar; toplamı malzemelerden hesaplanan değerle verir', () => {
    const recipe = seed.foods.find((f) => f.recipeYieldG !== null)!
    const first = seed.planMeals.find((m) => m.mealPlanId === seed.mealPlans[daily]!.id)!
    const items = [{ ...seed.planMealItems[0]!, planMealId: first.id, foodId: recipe.id, quantity: 100 }]
    const { doc } = build(daily, { items, macros: true })
    expect(lines(doc)[0]).toMatch(new RegExp(`^${recipe.name.replace(/[()]/g, '\\$&')}.*: 100 g`))
    expect(doc.days[0]!.totals).toContain(`${formatNumber(foodsById.get(recipe.id)!.energyKcal, 0)} kcal`)
  })

  it('saati ve düzeltilmiş notu ekler; besin satırlarına yazım düzeltmesi uygulamaz', () => {
    const first = seed.planMeals.find((m) => m.mealPlanId === seed.mealPlans[daily]!.id)!
    const plain = { ...food('Muz'), name: 'yogurt ,karisimi' }
    const items = [{ ...seed.planMealItems[0]!, planMealId: first.id, foodId: plain.id, quantity: 50 }]
    const plan = seed.mealPlans[daily]!
    const client = seed.clients.find((c) => c.id === plan.clientId)!
    const make = (notes: boolean) => buildPlanDocument(plan, client, [{ ...first, time: '08:30', notes: 'yavas yiyin' }], seed.mealTypes, '', { items, foodsById: new Map([[plain.id, plain]]), notes })
    // Öğün notu iç not olabilir; istenmedikçe danışana gitmez.
    expect(make(false).days[0]!.meals[0]!.note).toBeUndefined()
    const doc = make(true)
    const meal = doc.days[0]!.meals[0]!
    expect(meal.name.endsWith(' · 08:30')).toBe(true)
    expect(meal.note).toEqual(['Yavaş yiyin'])
    expect(meal.lines[0]!.startsWith('yogurt ,karisimi: 50 g')).toBe(true)
  })

  it('enerji ve makrolar yalnızca istenince, gün toplamı olarak eklenir', () => {
    expect(build(daily).doc.days.every((d) => d.totals === undefined)).toBe(true)
    const { doc, meals } = build(daily, { macros: true })
    const total = dayTotals(1, meals, seed.planMealItems, foodsById)
    expect(doc.days[0]!.totals).toBe(
      `Gün toplamı: ${formatNumber(total.energyKcal, 0)} kcal · Protein ${formatNumber(total.proteinG)} g · Karbonhidrat ${formatNumber(total.carbsG)} g · Yağ ${formatNumber(total.fatG)} g`,
    )
  })

  it('besin bilgisi eksikse toplam yerine eksik olduğunu yazar', () => {
    const { doc } = build(daily, { macros: true, foodsById: new Map() })
    expect(doc.days[0]!.totals).toBe('Gün toplamı: besin bilgisi eksik olduğu için hesaplanamadı')
    expect(lines(doc)[0]).toContain('Bilinmeyen besin')
  })

  it('plan notunu kendiliğinden eklemez; istenirse ekler', () => {
    const notes = 'İç not: kontrolde bakılacak'
    expect(build(daily, {}, { notes }).doc.recommendations).toEqual([])
    expect(build(daily, { notes: true }, { notes }).doc.recommendations).toEqual([notes])
  })
})

describe('buildPlanDocument: seçenekli menü', () => {
  it('her öğün türünü haftalık adediyle bölüm yapar, seçenekleri numaralar ve seçenek toplamı verir', () => {
    const { doc, plan, meals } = build(options, { macros: true })
    const breakfast = seed.mealTypes.find((t) => t.name === 'Kahvaltı')!
    const perWeek = plan.weeklyQuotas.find((q) => q.mealTypeId === breakfast.id)!.perWeek
    expect(doc.days[0]!.heading).toBe(`Kahvaltı · haftada ${perWeek} kez`)
    expect(doc.days[0]!.meals.map((m) => m.name)).toEqual(['1. seçenek', '2. seçenek', '3. seçenek'])
    const first = meals.find((m) => m.mealTypeId === breakfast.id && m.dayNumber === 1)!
    expect(doc.days[0]!.meals[0]!.totals).toContain(`Toplam: ${formatNumber(mealTotals(first.id, seed.planMealItems, foodsById).energyKcal, 0)} kcal`)
    expect(doc.days.every((d) => d.totals === undefined)).toBe(true)
    expect(build(options, {}, { notes: 'iç not' }).doc.recommendations).toEqual([])
  })
})

describe('buildPlanDocument: serbest menü', () => {
  it('elle yazılan metni düzeltir, plan notunu Öneriler olarak her zaman ekler ve toplam yazmaz', () => {
    const plan = { ...seed.mealPlans[daily]!, kind: 'text' as const, notes: 'gunde 2 litre su icin' }
    const client = seed.clients.find((c) => c.id === plan.clientId)!
    const meal = { ...seed.planMeals.find((m) => m.mealPlanId === plan.id)!, notes: 'sut ve ekmek' }
    const doc = buildPlanDocument(plan, client, [meal], seed.mealTypes, '', { items: seed.planMealItems, foodsById, macros: true })
    expect(doc.days[0]!.meals[0]).toEqual({ name: expect.any(String), lines: ['Süt ve ekmek'] })
    expect(doc.days[0]!.totals).toBeUndefined()
    expect(doc.recommendations).toEqual(['Günde 2 litre su için'])
  })
})
