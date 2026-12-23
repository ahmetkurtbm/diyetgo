/** Demo uygulamasından alınan yedeği diyetisyenin hesabına ekler. Var olan kayıtlara dokunmaz. */
import { istanbulDateOf, isMealTypeNameTaken, USDA_SOURCE_PREFIX } from '@diyetgo/shared'
import { parseBackup, REFERENCES } from '@diyetgo/shared/backup'
import type { SeedData } from '@diyetgo/shared/seed'
import { and, eq, isNull, like, or } from 'drizzle-orm'
import type { Db } from '../db/client'
import * as t from '../db/schema'
import { ApiError, pgErrorCode } from '../errors'
import { authIdOf, recordEvent } from './events'
import { withinClientLimit } from './plan'
import { createWriter, loadRows, lockAccount, NAMES, ownId, type Name, type Row, type Tx } from './records'

/** Parçası olduğu kayıt hesapta zaten varsa eklenmeyen kayıtlar: o plan veya tarif sonradan değişmiş olabilir. */
const PART_OF: Partial<Record<Name, { field: string; parent: Name }>> = {
  recipeIngredients: { field: 'recipeId', parent: 'foods' },
  planMeals: { field: 'mealPlanId', parent: 'mealPlans' },
  planMealItems: { field: 'planMealId', parent: 'planMeals' },
}

export async function importBackup(db: Db, ownerId: string, text: string, clientLimit: number | null = null): Promise<{ added: number; existing: number }> {
  const backup = parseBackup(text, istanbulDateOf(new Date()))
  if (!backup.ok) throw new ApiError('validation', backup.message)
  try {
    return await db.transaction(async (tx) => {
      const result = await withinClientLimit(tx, ownerId, clientLimit, 0, () => addRecords(tx, ownerId, backup.envelope.data, ownId))
      await recordEvent(tx, await authIdOf(tx, ownerId), 'data_imported')
      return result
    })
  } catch (error) {
    // Şemanın yakalamadığı ama veritabanının kabul etmediği değer (22: veri, 23: bütünlük kuralı).
    if (/^2[23]/.test(pgErrorCode(error) ?? '')) {
      throw new ApiError('validation', 'Yedek yüklenemedi: dosyada geçersiz kayıt var. Hesabınızda hiçbir şey değişmedi.')
    }
    throw error
  }
}

/** Aynı hazır besin mi: ad, marka, birim ve besin değerleri. */
const foodKey = (food: { name: string; brand: string | null; baseUnit: string; energyKcal: number; proteinG: number; carbsG: number; fatG: number }) =>
  JSON.stringify([food.name, food.brand, food.baseUnit, food.energyKcal, food.proteinG, food.carbsG, food.fatG])

/** Hazır listeden gelen (tarif olmayan) besin: örnek değer veya USDA kaynaklı. */
const isListFood = (food: { isSample: boolean; source: string | null; recipeYieldG: number | null }) =>
  food.recipeYieldG === null && (food.isSample || food.source?.startsWith(USDA_SOURCE_PREFIX) === true)

/**
 * Hesapta bulunmayan kayıtları ekler. Dosyadaki kimlik hesapta zaten varsa korunur (hesaptan alınan
 * yedek); yoksa `idFor` hesaptaki karşılığını verir.
 */
export async function addRecords(tx: Tx, ownerId: string, data: SeedData, idFor: (ownerId: string, name: Name, id: string) => string) {
  const writer = createWriter(tx, ownerId, await lockAccount(tx, ownerId))
  const mealTypes = await tx.select({ id: t.mealTypes.id, name: t.mealTypes.name }).from(t.mealTypes).where(eq(t.mealTypes.ownerId, ownerId))

  const ids = new Map<string, string>()
  const newId = (name: Name, id: string) => ids.get(`${name}:${id}`)!
  for (const name of NAMES) {
    const present = await loadRows(tx, ownerId, name, data[name].map((record) => record.id))
    for (const { id } of data[name]) ids.set(`${name}:${id}`, present.has(id.toLowerCase()) ? id.toLowerCase() : idFor(ownerId, name, id))
  }
  // Dosyadaki hazır besin hesapta başka kimlikle varsa o kullanılır.
  const listed = await tx
    .select()
    .from(t.foods)
    .where(and(eq(t.foods.ownerId, ownerId), or(eq(t.foods.isSample, true), like(t.foods.source, `${USDA_SOURCE_PREFIX}%`)), isNull(t.foods.recipeYieldG)))
  const listedIds = new Map<string, string[]>()
  for (const food of listed) listedIds.set(foodKey(food), [...(listedIds.get(foodKey(food)) ?? []), food.id])
  for (const food of data.foods) {
    const key = `foods:${food.id}`
    if (!isListFood(food) || ids.get(key) === food.id.toLowerCase()) continue
    const same = listedIds.get(foodKey(food))
    if (same && !same.includes(ids.get(key)!)) ids.set(key, same[0]!)
  }
  // Hesapta aynı adla öğün türü varsa (ör. varsayılan "Kahvaltı") o kullanılır.
  for (const { id, name } of data.mealTypes) {
    const key = `mealTypes:${id}`
    const same = mealTypes.some((m) => m.id === ids.get(key)) ? undefined : mealTypes.find((m) => isMealTypeNameTaken([m], name, null))
    if (same) ids.set(key, same.id)
  }

  const added = new Map<Name, Set<string>>()
  let total = 0
  for (const name of NAMES) {
    const references = REFERENCES.filter(([from]) => from === name)
    const partOf = PART_OF[name]
    const rows = (data[name] as unknown as Row[])
      .map((record) => {
        const row: Row = { ...record, id: newId(name, record.id) }
        for (const [, field, target] of references) row[field] = newId(target, record[field] as string)
        return row
      })
      .filter((row) => !partOf || added.get(partOf.parent)!.has(row[partOf.field] as string))
    if (name === 'mealPlans') {
      for (const row of rows as (Row & { weeklyQuotas: { mealTypeId: string }[] })[]) {
        row.weeklyQuotas = row.weeklyQuotas
          .filter((q) => ids.has(`mealTypes:${q.mealTypeId}`))
          .map((q) => ({ ...q, mealTypeId: newId('mealTypes', q.mealTypeId) }))
      }
    }
    const inserted = await writer.addMissing(name, rows)
    added.set(name, inserted)
    total += inserted.size
  }
  await writer.finish()
  const all = Object.values(data).reduce((sum, records) => sum + records.length, 0)
  return { added: total, existing: all - total }
}
