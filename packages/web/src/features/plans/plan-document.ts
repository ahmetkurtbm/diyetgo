/**
 * Planı dışa aktarılacak belgeye çevirir:
 * - serbest menü: öğünlerin elle yazılan `notes` metni düzeltilip sıralanır;
 * - gün gün menü: her öğünün besinleri miktarlarıyla, gün gün;
 * - seçenekli menü: her öğün türü bir bölüm, seçenekler numaralı.
 * Besin satırlarına yazım düzeltmesi uygulanmaz. Planın `notes` alanı serbest menüde her zaman "Öneriler"
 * olur; diğer türlerde plan ve öğün notları iç not olabileceği için yalnızca istenirse eklenir.
 */
import {
  dayTotals,
  mealLines,
  mealTotals,
  planDayDate,
  type Client,
  type Food,
  type MealPlan,
  type MealType,
  type Nutrients,
  type PlanDocument,
  type PlanMeal,
  type PlanMealItem,
} from '@diyetgo/shared'
import { formatDate, formatLongDate, formatNumber } from '../../lib/format'
import { baseUnitLabels, foodLabel, fullName, portionText } from '../../lib/labels'

export type PlanDocumentOptions = {
  items?: readonly PlanMealItem[]
  /** Tarif değerleri hesaplanmış besinler (bkz. `resolveRecipeFoods`). */
  foodsById?: ReadonlyMap<string, Food>
  /** Gün veya seçenek toplamı olarak enerji ve makrolar. */
  macros?: boolean
  /** Serbest menü dışında planın ve öğünlerin notlarını da ekler; iç not olabilecekleri için kapalı gelir. */
  notes?: boolean
}

/** MealCard'daki gösterimle aynı: ad, temel birimde miktar ve varsa porsiyon karşılığı. */
function itemRow(item: PlanMealItem, food: Food | undefined) {
  return {
    name: food ? foodLabel(food) : 'Bilinmeyen besin',
    amount: `${formatNumber(item.quantity, 2)} ${food ? baseUnitLabels[food.baseUnit] : 'g'}`,
    portion: food ? portionText(food, item.quantity) : null,
  }
}

export function buildPlanDocument(
  plan: MealPlan,
  client: Client,
  meals: readonly PlanMeal[],
  mealTypes: readonly MealType[],
  dietitianName: string,
  { items = [], foodsById = new Map(), macros = false, notes = false }: PlanDocumentOptions = {},
): PlanDocument {
  const order = new Map(mealTypes.map((t) => [t.id, t]))
  const bySortOrder = (a: PlanMeal, b: PlanMeal) => (order.get(a.mealTypeId)?.sortOrder ?? 0) - (order.get(b.mealTypeId)?.sortOrder ?? 0)
  const typeName = (id: string) => order.get(id)?.name ?? 'Öğün'
  const itemsOf = (mealIds: ReadonlySet<string>) => items.filter((i) => mealIds.has(i.planMealId))

  /** Eksik besin varsa toplam hesaplanmaz; yanlış bir sayı yerine eksik olduğu yazılır. */
  function totalsLine(label: string, own: readonly PlanMealItem[], total: () => Nutrients): string | undefined {
    if (!macros || own.length === 0) return undefined
    if (own.some((i) => !foodsById.has(i.foodId))) return `${label}: besin bilgisi eksik olduğu için hesaplanamadı`
    const n = total()
    return `${label}: ${formatNumber(n.energyKcal, 0)} kcal · Protein ${formatNumber(n.proteinG)} g · Karbonhidrat ${formatNumber(n.carbsG)} g · Yağ ${formatNumber(n.fatG)} g`
  }

  /** Hesaplanan planlardaki bir öğün: besin satırları, saat ve not. */
  function itemMeal(meal: PlanMeal, name: string) {
    const note = notes ? mealLines(meal.notes) : []
    const rows = itemsOf(new Set([meal.id])).map((i) => itemRow(i, foodsById.get(i.foodId)))
    return {
      name: meal.time ? `${name} · ${meal.time}` : name,
      rows,
      lines: rows.map(({ name: food, amount, portion }) => `${food}: ${amount}${portion ? ` (${portion})` : ''}`),
      ...(note.length > 0 && { note }),
    }
  }
  const hasContent = (meal: PlanDocument['days'][number]['meals'][number]) => meal.lines.length > 0 || meal.note !== undefined

  const dayNumbers = [...new Set(meals.map((m) => m.dayNumber))].sort((a, b) => a - b)
  let days: PlanDocument['days']
  if (plan.kind === 'options') {
    // Öğünlerin `dayNumber` alanı seçenek numarasıdır; ekrandaki numarayla aynı kalır.
    days = [...mealTypes]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((type) => {
        const perWeek = plan.weeklyQuotas.find((q) => q.mealTypeId === type.id)?.perWeek ?? 0
        return {
          heading: perWeek > 0 ? `${type.name} · haftada ${perWeek} kez` : type.name,
          meals: meals
            .filter((m) => m.mealTypeId === type.id)
            .sort((a, b) => a.dayNumber - b.dayNumber)
            .map((m) => {
              const totals = totalsLine('Toplam', itemsOf(new Set([m.id])), () => mealTotals(m.id, items, foodsById))
              return { ...itemMeal(m, `${m.dayNumber}. seçenek`), ...(totals && { totals }) }
            })
            .filter(hasContent),
        }
      })
  } else {
    days = dayNumbers.map((dayNumber) => {
      const own = meals.filter((m) => m.dayNumber === dayNumber).sort(bySortOrder)
      const totals =
        plan.kind === 'daily'
          ? totalsLine('Gün toplamı', itemsOf(new Set(own.map((m) => m.id))), () => dayTotals(dayNumber, meals, items, foodsById))
          : undefined
      return {
        heading: `${dayNumber}. Gün · ${formatLongDate(planDayDate(plan.startDate, dayNumber))}`,
        meals:
          plan.kind === 'text'
            ? own.map((m) => ({ name: typeName(m.mealTypeId), lines: mealLines(m.notes) })).filter(hasContent)
            : own.map((m) => itemMeal(m, typeName(m.mealTypeId))).filter(hasContent),
        ...(totals && { totals }),
      }
    })
  }

  return {
    title: plan.title,
    clientName: fullName(client),
    dietitianName: dietitianName.trim(),
    periodLabel: plan.endDate ? `${formatDate(plan.startDate)} – ${formatDate(plan.endDate)}` : formatDate(plan.startDate),
    recommendations: plan.kind === 'text' || notes ? mealLines(plan.notes) : [],
    days: days.filter((day) => day.meals.length > 0),
  }
}
