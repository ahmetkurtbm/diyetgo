/**
 * Yedek dosyasının biçimi. Demo modu verisini bu biçimde saklar ve dışa verir; sunucu aynı dosyayı
 * gerçek hesaba aktarır. Sürüm yükseltme ve doğrulama bu yüzden ortaktır.
 */
import { EXCHANGE_GROUPS } from './exchanges'
import { FOOD_CATALOG } from './food-catalog'
import {
  appointmentSchema,
  clientConditionSchema,
  clientGoalSchema,
  clientMedicationSchema,
  clientRecommendationSchema,
  clientSchema,
  foodSchema,
  instantSchema,
  mealPlanSchema,
  mealTypeSchema,
  measurementSchema,
  planMealItemSchema,
  planMealSchema,
  recipeIngredientSchema,
} from './schemas'
import { createSeedData, type SeedData } from './seed'

/**
 * Veri biçiminin sürümü. Eski sürümler açılışta kayıpsız yükseltilir (bkz. `upgrade`):
 * - 2: ölçümlere uyluk çevresi (`thighCm`); danışanlara ilaç, hastalık ve öneri koleksiyonları.
 * - 3: besinlere pişirme yöntemi ve tarif alanları (`cookingMethod`, `recipeYieldG`); tarif malzemeleri.
 * - 4: planlara tür ve haftalık adetler (`kind`, `weeklyQuotas`); mevcut planlar günlük menüdür.
 * - 5: başlangıç besin listesi (`FOOD_CATALOG`) eksikse eklenir; mevcut besinlere dokunulmaz.
 * - 6: listeye eklenen kahvaltılıklar ve yemekler aynı şekilde eklenir.
 * - 7: besin değişimleri (`EXCHANGE_GROUPS`, `baseUnit: 'exchange'`) eksikse eklenir.
 */
export const BACKUP_VERSION = 7

export type BackupEnvelope = { version: typeof BACKUP_VERSION; seededAt: string; data: SeedData }
export type BackupError = { reason: 'corrupt' | 'unsupported_version' | 'invalid'; message: string }

/** Dizideki her nesne kayda eksik alanları varsayılan değerle ekler; mevcut değerlere dokunmaz. */
const withDefaults = (records: unknown, defaults: Record<string, unknown>) =>
  Array.isArray(records) ? records.map((r: unknown) => (typeof r === 'object' && r !== null ? { ...defaults, ...r } : r)) : records

/** Başlangıç besin listesinden ve değişimlerden, kimliği henüz bulunmayan besinleri ekler. */
function withCatalogFoods(foods: unknown, today: string) {
  if (!Array.isArray(foods)) return foods
  const ids = new Set(foods.map((f: unknown) => (typeof f === 'object' && f !== null ? (f as { id?: unknown }).id : undefined)))
  const names = new Set([...FOOD_CATALOG.map(([name]) => name), ...EXCHANGE_GROUPS.map((g) => g.name)])
  const catalog = createSeedData(today).foods.filter((f) => names.has(f.name) && !ids.has(f.id))
  return [...foods, ...catalog]
}

const upgrades: Record<number, (data: Record<string, unknown>, today: string) => Record<string, unknown>> = {
  1: (data) => ({
    ...data,
    measurements: withDefaults(data.measurements, { thighCm: null }),
    clientMedications: [],
    clientConditions: [],
    clientRecommendations: [],
  }),
  2: (data) => ({ ...data, foods: withDefaults(data.foods, { cookingMethod: null, recipeYieldG: null }), recipeIngredients: [] }),
  3: (data) => ({ ...data, mealPlans: withDefaults(data.mealPlans, { kind: 'daily', weeklyQuotas: [] }) }),
  4: (data, today) => ({ ...data, foods: withCatalogFoods(data.foods, today) }),
  5: (data, today) => ({ ...data, foods: withCatalogFoods(data.foods, today) }),
  6: (data, today) => ({ ...data, foods: withCatalogFoods(data.foods, today) }),
}

/**
 * Eski sürümdeki veriyi adım adım güncel biçime çevirir; mevcut kayıtlar korunur, yalnızca yeni alanlar
 * boş değerle eklenir. Tanınmayan sürüm veya yapı olduğu gibi döner; `validate` reddeder.
 */
export function upgrade(value: unknown, today: string): unknown {
  if (typeof value !== 'object' || value === null) return value
  let envelope = value as { version?: unknown; data?: unknown }
  while (typeof envelope.version === 'number' && upgrades[envelope.version] && typeof envelope.data === 'object' && envelope.data !== null) {
    envelope = { ...envelope, version: envelope.version + 1, data: upgrades[envelope.version]!(envelope.data as Record<string, unknown>, today) }
  }
  return envelope === value ? value : envelope
}

/** Her koleksiyonun kayıt şeması. */
export const collectionSchemas = {
  clients: clientSchema,
  measurements: measurementSchema,
  foods: foodSchema,
  mealTypes: mealTypeSchema,
  mealPlans: mealPlanSchema,
  planMeals: planMealSchema,
  planMealItems: planMealItemSchema,
  appointments: appointmentSchema,
  clientGoals: clientGoalSchema,
  clientMedications: clientMedicationSchema,
  clientConditions: clientConditionSchema,
  clientRecommendations: clientRecommendationSchema,
  recipeIngredients: recipeIngredientSchema,
} satisfies Record<keyof SeedData, { safeParse(value: unknown): { success: boolean } }>

/** Kayıtların hangi koleksiyondaki kayda bağlandığı: [koleksiyon, alan, hedef koleksiyon]. */
export const REFERENCES = [
  ['measurements', 'clientId', 'clients'],
  ['mealPlans', 'clientId', 'clients'],
  ['planMeals', 'mealPlanId', 'mealPlans'],
  ['planMeals', 'mealTypeId', 'mealTypes'],
  ['planMealItems', 'planMealId', 'planMeals'],
  ['planMealItems', 'foodId', 'foods'],
  ['appointments', 'clientId', 'clients'],
  ['clientGoals', 'clientId', 'clients'],
  ['clientMedications', 'clientId', 'clients'],
  ['clientConditions', 'clientId', 'clients'],
  ['clientRecommendations', 'clientId', 'clients'],
  ['recipeIngredients', 'recipeId', 'foods'],
  ['recipeIngredients', 'foodId', 'foods'],
] as const

/**
 * Yedekten yüklenen verinin kayıtlar arası bütünlüğü: kimlikler koleksiyon içinde benzersiz olmalı ve
 * her bağ var olan bir kaydı göstermeli (veritabanındaki birincil ve yabancı anahtar kuralları).
 */
function relationIssue(data: Record<string, unknown[]>): string | null {
  const ids = new Map<string, Set<unknown>>()
  for (const name of Object.keys(collectionSchemas)) {
    const set = new Set((data[name] as { id?: unknown }[]).map((r) => r.id))
    if (set.size !== data[name]!.length) return `Yedekte aynı kimlikli birden çok kayıt var (${name}).`
    ids.set(name, set)
  }
  for (const [name, field, target] of REFERENCES) {
    if ((data[name] as Record<string, unknown>[]).some((r) => !ids.get(target)!.has(r[field]))) {
      return `Yedekte bağlı olduğu kaydı olmayan kayıt var (${name}).`
    }
  }
  return null
}

/** Yalnızca bilinen koleksiyonları ve şemadaki alanları tutar; fazlalıklar yedekle depoya yazılmaz. */
function sanitize(data: Record<string, unknown[]>): SeedData {
  return Object.fromEntries(
    Object.entries(collectionSchemas).map(([name, schema]) => [name, data[name]!.map((record) => (schema as unknown as { parse(v: unknown): unknown }).parse(record))]),
  ) as unknown as SeedData
}

export function validate(value: unknown): BackupError | null {
  if (typeof value !== 'object' || value === null) return { reason: 'corrupt', message: 'Veriler okunamadı.' }
  const envelope = value as Partial<BackupEnvelope>
  if (envelope.version !== BACKUP_VERSION) {
    return { reason: 'unsupported_version', message: `Verilerin sürümü (${String(envelope.version)}) tanınmıyor.` }
  }
  if (!instantSchema.safeParse(envelope.seededAt).success || typeof envelope.data !== 'object' || envelope.data === null) {
    return { reason: 'invalid', message: 'Verilerin yapısı geçersiz.' }
  }
  for (const [name, schema] of Object.entries(collectionSchemas)) {
    const records: unknown = (envelope.data as Record<string, unknown>)[name]
    if (!Array.isArray(records) || !records.every((record) => schema.safeParse(record).success)) {
      return { reason: 'invalid', message: `Verilerde geçersiz kayıt var (${name}).` }
    }
  }
  return null
}

/** Yedek dosyasını okur, eski sürümse yükseltir ve doğrular. */
export function parseBackup(text: string, today: string): { ok: true; envelope: BackupEnvelope } | { ok: false; message: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, message: 'Dosya okunamadı. Diyetgo yedek dosyası seçin.' }
  }
  const upgraded = upgrade(parsed, today)
  const error = validate(upgraded)
  if (error) return { ok: false, message: `Yedek yüklenemedi: ${error.message}` }
  const envelope = upgraded as BackupEnvelope
  const data = envelope.data as unknown as Record<string, unknown[]>
  const issue = relationIssue(data)
  if (issue) return { ok: false, message: `Yedek yüklenemedi: ${issue}` }
  return { ok: true, envelope: { version: BACKUP_VERSION, seededAt: envelope.seededAt, data: sanitize(data) } }
}
