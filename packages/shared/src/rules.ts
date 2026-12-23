/**
 * İki çalışma modunun (API ve demo) aynı şekilde uygulaması gereken iş kuralları.
 * Fonksiyonlar saftır; "bugün" gibi değerler çağıran taraftan verilir.
 */
import { addDays, daysBetween } from './dates'
import { LIMITS, type Appointment, type Client, type ClientGoal, type Food, type MealPlan, type MealType, type PlanMeal, type PlanMealItem } from './schemas'

// ---------- Arşivleme ----------
//
// Arşivleme mevcut kayıtları etkilemez; yalnızca yeni bağlantıları engeller.

/** Arşivlenmiş danışana yeni plan veya randevu eklenemez. */
export function canAddPlanOrAppointment(client: Pick<Client, 'archivedAt'>): boolean {
  return client.archivedAt === null
}

/**
 * Tarife malzeme olarak eklenebilir mi? Tarif başka bir tarifin malzemesi olamaz (döngü olmaması için);
 * arşivlenmiş besin yalnızca zaten o tarifin malzemesiyse kalabilir.
 */
export function recipeIngredientIssue(food: Pick<Food, 'id' | 'archivedAt' | 'recipeYieldG' | 'baseUnit'>, currentFoodIds: ReadonlySet<string>): string | null {
  if (food.recipeYieldG !== null) return 'Bir tarif başka bir tarifin malzemesi olamaz'
  if (food.baseUnit === 'exchange') return 'Değişim tarif malzemesi olamaz'
  if (food.archivedAt !== null && !currentFoodIds.has(food.id)) return 'Arşivlenmiş besin yeni tarife eklenemez'
  return null
}

/**
 * Besin ile tarif arasındaki tür değişikliği: malzemesi olan tarif besine çevrilemez; başka bir tarifte
 * malzeme olarak kullanılan besin tarife çevrilemez (tarif tarifin malzemesi olamaz).
 */
export function foodKindChangeIssue(
  wasRecipe: boolean,
  willBeRecipe: boolean,
  facts: { hasIngredients: boolean; usedAsIngredient: boolean },
): { field: 'recipeYieldG'; message: string } | null {
  if (wasRecipe && !willBeRecipe && facts.hasIngredients) {
    return { field: 'recipeYieldG', message: 'Malzemeleri olan tarif besine çevrilemez; önce malzemeleri kaldırın' }
  }
  if (!wasRecipe && willBeRecipe && facts.usedAsIngredient) {
    return { field: 'recipeYieldG', message: 'Bu besin bir tarifte malzeme olarak kullanılıyor; tarife çevrilemez' }
  }
  return null
}

/** Arşivlenmiş besin yeni öğün içeriğine eklenemez; mevcut içeriklerde görünmeye devam eder. */
export function canAddFoodToMeal(food: Pick<Food, 'archivedAt'>): boolean {
  return food.archivedAt === null
}

// ---------- Hedef dönemleri ----------
//
// Dahil olma kuralı: Bir hedef dönemi `validFrom` ve `validTo` günlerini KAPSAR (kapalı aralık).
// `validTo = null` dönemin açık uçlu olduğunu belirtir. Bu nedenle:
// - 31 Mart'ta biten ve 1 Nisan'da başlayan iki hedef çakışmaz.
// - İkisi de 31 Mart'ı kapsıyorsa çakışır.
// - Hedef, `validTo` gününün kendisinde hâlâ aktiftir.

type GoalPeriod = Pick<ClientGoal, 'validFrom' | 'validTo'>

export function goalPeriodsOverlap(a: GoalPeriod, b: GoalPeriod): boolean {
  return (b.validTo === null || a.validFrom <= b.validTo) && (a.validTo === null || b.validFrom <= a.validTo)
}

export function isGoalActiveOn(goal: GoalPeriod, date: string): boolean {
  return goal.validFrom <= date && (goal.validTo === null || date <= goal.validTo)
}

/** Verilen günde aktif olan hedef. Kurallara uyan veride en fazla bir tane olabilir. */
export function findActiveGoal<T extends GoalPeriod>(goals: readonly T[], date: string): T | undefined {
  return goals.find((g) => isGoalActiveOn(g, date))
}

export type GoalPlacement =
  | { ok: true; close: { id: string; validTo: string } | null }
  | { ok: false; conflictingIds: string[] }

/**
 * Bir danışana yeni hedef eklenip eklenemeyeceğini belirler.
 *
 * Açık uçlu mevcut hedef, yeni hedeften önce başlıyorsa yeni hedefin başlangıcından bir gün önce
 * kapatılır (`close`); bu güncelleme yeni hedefle aynı işlemde uygulanmalıdır. Bunun dışında yeni
 * hedef hiçbir mevcut dönemle çakışamaz. `existing` yalnızca aynı danışanın hedeflerini içermelidir.
 */
export function planNewGoal(
  existing: readonly (GoalPeriod & Pick<ClientGoal, 'id'>)[],
  newGoal: GoalPeriod,
): GoalPlacement {
  const open = existing.find((g) => g.validTo === null)
  const close = open && open.validFrom < newGoal.validFrom ? { id: open.id, validTo: addDays(newGoal.validFrom, -1) } : null
  const conflictingIds = existing
    .map((g) => (close && g.id === close.id ? { ...g, validTo: close.validTo } : g))
    .filter((g) => goalPeriodsOverlap(g, newGoal))
    .map((g) => g.id)
  return conflictingIds.length > 0 ? { ok: false, conflictingIds } : { ok: true, close }
}

// ---------- Randevular ----------
//
// Randevu aralıkları yarı açıktır: `[startsAt, endsAt)`. 10:00–10:30 ile 10:30–11:00 çakışmaz.

type AppointmentSlot = Pick<Appointment, 'startsAt' | 'endsAt'>

export function appointmentsOverlap(a: AppointmentSlot, b: AppointmentSlot): boolean {
  return Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt)
}

/**
 * Aday randevuyla çakışan randevular. İptal edilmiş randevular yer tutmaz; düzenlenen randevunun
 * kendisi (`candidate.id`) karşılaştırmaya alınmaz. Danışandan bağımsızdır; `existing` yalnızca aynı
 * diyetisyenin randevularını içermelidir.
 */
export function findAppointmentConflicts<T extends AppointmentSlot & Pick<Appointment, 'id' | 'status'>>(
  candidate: AppointmentSlot & { id?: string; status?: Appointment['status'] },
  existing: readonly T[],
): T[] {
  if (candidate.status === 'cancelled') return []
  return existing.filter((a) => a.status !== 'cancelled' && a.id !== candidate.id && appointmentsOverlap(a, candidate))
}

/**
 * Bitiş saati geçtiği hâlde hâlâ "planlandı" durumundaki randevu: diyetisyenin tamamlandı, gelmedi
 * veya iptal olarak işaretlemesi beklenir. `now` UTC milisaniyedir.
 */
export function isAppointmentOverdue(appointment: Pick<Appointment, 'status' | 'endsAt'>, now: number): boolean {
  return appointment.status === 'scheduled' && Date.parse(appointment.endsAt) <= now
}

// ---------- Plan günleri ----------
//
// Plan günleri görelidir: gün 1 = `startDate`, gün N = `startDate + (N − 1)`.

type PlanPeriod = Pick<MealPlan, 'startDate' | 'endDate'>
type PlanSlot = PlanPeriod & Pick<MealPlan, 'kind'>

/** Planın gün sayısı (başlangıç ve bitiş dahil); bitişi olmayan planlarda `null`. */
export function planLengthDays(plan: PlanPeriod): number | null {
  return plan.endDate === null ? null : daysBetween(plan.startDate, plan.endDate) + 1
}

export function planDayDate(startDate: string, dayNumber: number): string {
  if (!Number.isInteger(dayNumber) || dayNumber < 1) throw new RangeError(`Geçersiz plan günü: ${dayNumber}`)
  return addDays(startDate, dayNumber - 1)
}

/** Gün numarası planın süresi içinde mi? Bitişi olmayan planlarda yalnızca `dayNumber ≥ 1` aranır. */
export function isDayWithinPlan(plan: PlanPeriod, dayNumber: number): boolean {
  if (!Number.isInteger(dayNumber) || dayNumber < 1) return false
  const length = planLengthDays(plan)
  return length === null || dayNumber <= length
}

/**
 * Öğünün `dayNumber` alanı plan için geçerli mi? Günlük planda gün plan süresinde olmalıdır;
 * seçenekli planda bu alan seçenek numarasıdır ve 1'den büyük bir tam sayı olması yeter.
 */
export function isMealSlotValid(plan: PlanSlot, dayNumber: number): boolean {
  if (plan.kind === 'options') return Number.isInteger(dayNumber) && dayNumber >= 1
  return isDayWithinPlan(plan, dayNumber)
}

/** Plan süresi değişince dışarıda kalacak öğünler; bunlar varken süre değiştirilemez. */
export function mealsOutsidePlan<T extends Pick<PlanMeal, 'dayNumber'>>(plan: PlanSlot, meals: readonly T[]): T[] {
  return meals.filter((m) => !isMealSlotValid(plan, m.dayNumber))
}

/**
 * Öğün kopyalamada her kaynak öğünün gideceği yer. Kaynağın kendi yerine kopyalama atlanır;
 * hedefin öğün türü boşsa kaynağınki kullanılır. Aynı kaynak aynı yere birden çok kez yazılmaz
 * (hedef listesindeki tekrarlar tek sayılır).
 */
export function mealCopySlots<T extends Pick<PlanMeal, 'dayNumber' | 'mealTypeId'>>(
  sources: readonly T[],
  targets: readonly { dayNumber: number; mealTypeId: string | null }[],
): { source: T; dayNumber: number; mealTypeId: string }[] {
  const seen = new Set<string>()
  return targets.flatMap((t) =>
    sources
      .map((source, index) => ({ source, index, dayNumber: t.dayNumber, mealTypeId: t.mealTypeId ?? source.mealTypeId }))
      .filter((slot) => slot.dayNumber !== slot.source.dayNumber || slot.mealTypeId !== slot.source.mealTypeId)
      .filter((slot) => {
        const key = `${slot.index}:${slot.dayNumber}:${slot.mealTypeId}`
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      .map(({ source, dayNumber, mealTypeId }) => ({ source, dayNumber, mealTypeId })),
  )
}

/** Tek istekle çok sayıda kayıt oluşturulup veritabanı herkes için yavaşlatılamaz. */
export function mealCopyIssue(slots: readonly { source: Pick<PlanMeal, 'id'> }[], items: readonly Pick<PlanMealItem, 'planMealId'>[]): string | null {
  const itemCount = new Map<string, number>()
  for (const { planMealId } of items) itemCount.set(planMealId, (itemCount.get(planMealId) ?? 0) + 1)
  const total = slots.reduce((sum, { source }) => sum + (itemCount.get(source.id) ?? 0), 0)
  return slots.length > LIMITS.copySlots || total > LIMITS.copyItems ? 'Tek seferde bu kadar çok öğün kopyalanamaz. Daha az gün seçin' : null
}

/** Öğünleri olan planın türü (günlük / seçenekli) değiştirilemez; öğünlerin anlamı değişirdi. */
export function planKindChangeIssue(previous: MealPlan['kind'], next: MealPlan['kind'], mealCount: number): string | null {
  return previous !== next && mealCount > 0 ? 'Öğünleri olan planın türü değiştirilemez' : null
}

// ---------- Öğün türleri ----------

/** Arşivlenmiş öğün türü yeni öğünde seçilemez; düzenlenen öğünün mevcut türü korunabilir. */
export function canUseMealType(mealType: Pick<MealType, 'id' | 'archivedAt'>, previousMealTypeId?: string): boolean {
  return mealType.archivedAt === null || mealType.id === previousMealTypeId
}

const normalizeName = (name: string) => name.trim().toLocaleLowerCase('tr-TR')

/** Öğün türü adları büyük/küçük harf farkı gözetmeden (Türkçe kurallarıyla) benzersizdir. */
export function isMealTypeNameTaken(existing: readonly Pick<MealType, 'id' | 'name'>[], name: string, selfId: string | null): boolean {
  return existing.some((t) => t.id !== selfId && normalizeName(t.name) === normalizeName(name))
}
