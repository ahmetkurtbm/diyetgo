/**
 * `npm run db:seed`: demo diyetisyen hesabını ve `@diyetgo/shared/seed` içindeki kurgusal verileri
 * `DATABASE_URL` veritabanına yükler.
 *
 * - Hesap, gate olmadan çalışan yerel API'nin kullandığı deneme hesabıdır (`LOCAL_USER`).
 * - Veriler bu hesaba aittir. Kimlikler sabit olduğu için tekrar çalıştırıldığında mevcut kayıtlar
 *   atlanır, çoğalmaz. Tarihler seed'in ilk çalıştırıldığı güne göre hesaplanır.
 */
import { istanbulDateOf } from '@diyetgo/shared'
import { createSeedData } from '@diyetgo/shared/seed'
import { describeDatabaseUrl, requireEnv } from '../env'
import { ownerIdFor } from '../services/account'
import { LOCAL_USER } from '../identity'
import { createDb } from './client'
import * as t from './schema'

const url = requireEnv('DATABASE_URL')
console.log(`Seed hedefi: ${describeDatabaseUrl(url)}`)

const seed = createSeedData(istanbulDateOf(new Date()))
const db = createDb(url)
try {
  const ownerId = await ownerIdFor(db, LOCAL_USER)
  const owned = <T extends object>(rows: T[]) => rows.map((row) => ({ ...row, ownerId }))
  const inserted = await db.transaction(async (tx) => {
    // Üst kayıtlar önce eklenir (yabancı anahtar sırası). Plan öğünleri ve içerikleri planın sahibine aittir.
    const steps = [
      ['clients', t.clients, owned(seed.clients)],
      ['foods', t.foods, owned(seed.foods)],
      ['meal_types', t.mealTypes, owned(seed.mealTypes)],
      ['recipe_ingredients', t.recipeIngredients, seed.recipeIngredients],
      ['measurements', t.measurements, owned(seed.measurements)],
      ['meal_plans', t.mealPlans, owned(seed.mealPlans)],
      ['plan_meals', t.planMeals, seed.planMeals],
      ['plan_meal_items', t.planMealItems, seed.planMealItems],
      ['appointments', t.appointments, owned(seed.appointments)],
      ['client_goals', t.clientGoals, owned(seed.clientGoals)],
      ['client_medications', t.clientMedications, owned(seed.clientMedications)],
      ['client_conditions', t.clientConditions, owned(seed.clientConditions)],
      ['client_recommendations', t.clientRecommendations, owned(seed.clientRecommendations)],
    ] as const
    const counts: Record<string, number> = {}
    for (const [name, table, rows] of steps) {
      const result = await tx.insert(table).values(rows).onConflictDoNothing().returning({ id: table.id })
      counts[name] = result.length
    }
    return counts
  })
  console.log('Eklenen kayıtlar (mevcut olanlar atlandı):', inserted)
} finally {
  await db.$client.end()
}
