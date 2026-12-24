/** Diyetisyen hesabı: ilk girişte açılır, istenirse tüm kayıtlarıyla silinir. */
import { istanbulDateOf } from '@diyetgo/shared'
import { createStarterFoods } from '@diyetgo/shared/seed'
import { eq, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import type { GateUser } from '../identity'
import {
  appointments,
  clientConditions,
  clientGoals,
  clientMedications,
  clientRecommendations,
  clients,
  foods,
  mealPlans,
  mealTypes,
  measurements,
  pushSubscriptions,
  recipeIngredients,
  users,
} from '../db/schema'
import { ApiError } from '../errors'
import { isClientAccount } from './client-access'
import { recordEvent } from './events'
import { createWriter, lockAccount, ownId } from './records'

/** Yeni diyetisyen hesabı bu öğün türleriyle başlar. Adlar demodakiyle aynıdır; yedek aktarılınca eşleşirler. */
export const DEFAULT_MEAL_TYPES = [
  { name: 'Kahvaltı', sortOrder: 10 },
  { name: 'Ara öğün 1', sortOrder: 20 },
  { name: 'Öğle', sortOrder: 30 },
  { name: 'Ara öğün 2', sortOrder: 40 },
  { name: 'Akşam', sortOrder: 50 },
  { name: 'Gece ara öğünü', sortOrder: 60 },
] as const

/** Hazır besinler, demo yedeğindeki karşılıklarıyla aynı kimliği alır; sonradan aktarılınca çoğalmaz. */
const starterFoods = (ownerId: string) => createStarterFoods(istanbulDateOf(new Date())).map((food) => ({ ...food, id: ownId(ownerId, 'foods', food.id) }))

/** Hesapta bulunmayan hazır besinleri ekler; geçmişe işlendiği için diğer cihazlar da görür. */
export async function addStarterFoods(db: Db, ownerId: string): Promise<{ added: number; existing: number }> {
  return db.transaction(async (tx) => {
    const writer = createWriter(tx, ownerId, await lockAccount(tx, ownerId))
    const rows = starterFoods(ownerId)
    const added = await writer.addMissing('foods', rows)
    await writer.finish()
    return { added: added.size, existing: rows.length - added.size }
  })
}

/** auth hesabının buradaki kimliği. İlk girişte hesap, varsayılan öğün türleri ve hazır besinlerle açılır. */
export async function ownerIdFor(db: Db, { authId, name, email }: GateUser): Promise<string> {
  const find = async () => (await db.select().from(users).where(eq(users.authId, authId)))[0]
  const existing = await find()
  if (existing) {
    if (existing.name !== name || existing.email !== email) {
      await db.update(users).set({ name, email, updatedAt: sql`now()` }).where(eq(users.id, existing.id))
    }
    return existing.id
  }
  // Danışan ana sayfayı açınca boş bir diyetisyen hesabı oluşmasın.
  if (await isClientAccount(db, authId)) throw new ApiError('client_account', 'Bu hesap danışan hesabıdır.')
  const created = await db.transaction(async (tx) => {
    const [row] = await tx.insert(users).values({ authId, name, email }).onConflictDoNothing().returning({ id: users.id })
    if (row) {
      await tx.insert(mealTypes).values(DEFAULT_MEAL_TYPES.map((type) => ({ ...type, ownerId: row.id })))
      await tx.insert(foods).values(starterFoods(row.id).map((food) => ({ ...food, ownerId: row.id })))
    }
    return row
  })
  // Uygulama açılışta aynı anda birkaç istek gönderir; hesabı onlardan biri açmış olabilir.
  const id = created?.id ?? (await find())?.id
  if (!id) throw new Error('Hesap açılamadı.')
  return id
}

/**
 * Silme sırası `RESTRICT` bağlarına göredir: önce planlar (öğün ve içerikleri `CASCADE` ile gider) ve
 * danışana bağlı kayıtlar, sonra tarif malzemeleri, besin, öğün türü, danışanlar ve en son kullanıcı. Değişiklik geçmişi
 * kullanıcı satırıyla birlikte silinir.
 *
 * Her şey tek işlemdedir: kullanıcı satırı en başta kilitlenir (aynı anda kayıt ekleyen istekler
 * bekler, `owner_id` bağı satır kilidi ister) ve kullanıcı satırı aynı işlemde silinir. Böylece silme
 * ya tamamen olur ya hiç olmaz. auth'taki hesap durur; yeniden girilirse burada boş bir hesap açılır.
 */
export async function deleteOwnerData(db: Db, ownerId: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [user] = await tx.select({ authId: users.authId }).from(users).where(eq(users.id, ownerId)).for('update')
    await tx.delete(mealPlans).where(eq(mealPlans.ownerId, ownerId))
    for (const table of [appointments, clientGoals, measurements, clientMedications, clientConditions, clientRecommendations]) {
      await tx.delete(table).where(eq(table.ownerId, ownerId))
    }
    await tx.delete(recipeIngredients).where(eq(recipeIngredients.ownerId, ownerId))
    await tx.delete(foods).where(eq(foods.ownerId, ownerId))
    await tx.delete(mealTypes).where(eq(mealTypes.ownerId, ownerId))
    await tx.delete(clients).where(eq(clients.ownerId, ownerId))
    await tx.delete(users).where(eq(users.id, ownerId))
    if (user) {
      await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.authId, user.authId))
      await recordEvent(tx, user.authId, 'data_erased')
    }
  })
}
