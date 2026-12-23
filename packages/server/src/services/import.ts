/** Demo uygulamasından alınan yedeği diyetisyenin hesabına ekler. Var olan kayıtlara dokunmaz. */
import { istanbulDateOf, isMealTypeNameTaken } from '@diyetgo/shared'
import { parseBackup, REFERENCES } from '@diyetgo/shared/backup'
import type { SeedData } from '@diyetgo/shared/seed'
import { eq } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import type { Db } from '../db/client'
import * as t from '../db/schema'
import { ApiError, pgErrorCode } from '../errors'
import { lock, type Tx } from './common'

/** Üst kayıtlar önce eklenir (yabancı anahtar sırası). */
const TABLES = {
  clients: t.clients,
  foods: t.foods,
  mealTypes: t.mealTypes,
  recipeIngredients: t.recipeIngredients,
  measurements: t.measurements,
  mealPlans: t.mealPlans,
  planMeals: t.planMeals,
  planMealItems: t.planMealItems,
  appointments: t.appointments,
  clientGoals: t.clientGoals,
  clientMedications: t.clientMedications,
  clientConditions: t.clientConditions,
  clientRecommendations: t.clientRecommendations,
} satisfies Record<keyof SeedData, unknown>

type Name = keyof typeof TABLES
type Row = { id: string } & Record<string, unknown>

/** Parçası olduğu kayıt hesapta zaten varsa eklenmeyen kayıtlar: o plan veya tarif sonradan değişmiş olabilir. */
const PART_OF: Partial<Record<Name, { field: string; parent: Name }>> = {
  recipeIngredients: { field: 'recipeId', parent: 'foods' },
  planMeals: { field: 'mealPlanId', parent: 'mealPlans' },
  planMealItems: { field: 'planMealId', parent: 'planMeals' },
}

const ROWS_PER_INSERT = 1000

/**
 * Örnek kayıtların kimliği her demoda aynıdır; olduğu gibi yazılsa iki diyetisyenin kayıtları çakışırdı.
 * Yeni kimlik sahibe ve eski kimliğe bağlıdır: aynı yedek ikinci kez yüklenince kayıtlar çoğalmaz.
 */
function ownId(ownerId: string, name: Name, id: string): string {
  const hex = createHash('sha256').update(`${ownerId}:${name}:${id.toLowerCase()}`).digest('hex')
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export async function importBackup(db: Db, ownerId: string, text: string): Promise<{ added: number; existing: number }> {
  const backup = parseBackup(text, istanbulDateOf(new Date()))
  if (!backup.ok) throw new ApiError('validation', backup.message)
  try {
    return await db.transaction((tx) => insertAll(tx, ownerId, backup.envelope.data))
  } catch (error) {
    // Şemanın yakalamadığı ama veritabanının kabul etmediği değer (22: veri, 23: bütünlük kuralı).
    if (/^2[23]/.test(pgErrorCode(error) ?? '')) {
      throw new ApiError('validation', 'Yedek yüklenemedi: dosyada geçersiz kayıt var. Hesabınızda hiçbir şey değişmedi.')
    }
    throw error
  }
}

async function insertAll(tx: Tx, ownerId: string, data: SeedData) {
  // Aynı hesaba aynı anda iki aktarım yapılmaz; öğün türü adları da bu sırada değişmez.
  await lock(tx, `meal_types:${ownerId}`)
  const mealTypes = await tx.select({ id: t.mealTypes.id, name: t.mealTypes.name }).from(t.mealTypes).where(eq(t.mealTypes.ownerId, ownerId))

  const ids = new Map<string, string>()
  const newId = (name: Name, id: string) => ids.get(`${name}:${id}`)!
  for (const name of Object.keys(TABLES) as Name[]) {
    for (const { id } of data[name]) ids.set(`${name}:${id}`, ownId(ownerId, name, id))
  }
  // Hesapta aynı adla öğün türü varsa (ör. varsayılan "Kahvaltı") o kullanılır.
  for (const { id, name } of data.mealTypes) {
    const key = `mealTypes:${id}`
    const same = mealTypes.some((m) => m.id === ids.get(key)) ? undefined : mealTypes.find((m) => isMealTypeNameTaken([m], name, null))
    if (same) ids.set(key, same.id)
  }

  const added = new Map<Name, Set<string>>()
  let total = 0
  for (const [name, table] of Object.entries(TABLES) as [Name, (typeof TABLES)[Name]][]) {
    const references = REFERENCES.filter(([from]) => from === name)
    const partOf = PART_OF[name]
    const rows = (data[name] as Row[])
      .map((record) => {
        const row: Row = { ...record, id: newId(name, record.id) }
        for (const [, field, target] of references) row[field] = newId(target, record[field] as string)
        if ('ownerId' in table) row.ownerId = ownerId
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
    const inserted = new Set<string>()
    for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
      // Satırlar ortak şemayla doğrulandı; tablo türü döngüde bilinmediği için tek türe indirgenir.
      const chunk = rows.slice(i, i + ROWS_PER_INSERT) as unknown as (typeof t.clients.$inferInsert)[]
      const result = await tx.insert(table as typeof t.clients).values(chunk).onConflictDoNothing().returning({ id: t.clients.id })
      for (const { id } of result) inserted.add(id)
    }
    added.set(name, inserted)
    total += inserted.size
  }
  const all = Object.values(data).reduce((sum, records) => sum + records.length, 0)
  return { added: total, existing: all - total }
}
