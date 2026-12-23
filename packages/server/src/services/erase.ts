/** Danışanın bütün kayıtlarıyla kalıcı silinmesi. */
import { REFERENCES } from '@diyetgo/shared/backup'
import { and, eq, inArray, isNotNull, or, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import * as t from '../db/schema'
import { ApiError } from '../errors'
import { authIdOf, recordEvent } from './events'
import { childrenOf, createWriter, loadRows, lockAccount, type Name, type Row, type Tx } from './records'

/**
 * Danışanı ve ona bağlı her kaydı siler; silme geçmişe işlenir, diğer cihazlar da siler. Geçmişteki
 * içerik aynı işlemde kalıcı olarak boşaltılır; yalnızca kimlik satırları kalır. Daha önce silinmiş
 * danışanın geçmişteki içeriği de boşaltılır.
 */
export async function eraseClient(db: Db, ownerId: string, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    const writer = createWriter(tx, ownerId, await lockAccount(tx, ownerId))
    const client = (await loadRows(tx, ownerId, 'clients', [id])).get(id)
    if (!client && !(await wasDeleted(tx, ownerId, id))) throw new ApiError('not_found', 'Danışan bulunamadı.')

    const records: [Name, Row[]][] = []
    for (const [from, field, target] of REFERENCES) {
      if (target === 'clients') records.push([from, await childrenOf(tx, ownerId, from, field, [id])])
    }
    const plans = records.find(([name]) => name === 'mealPlans')![1].map((row) => row.id)
    const meals = await childrenOf(tx, ownerId, 'planMeals', 'mealPlanId', plans)
    const items = await childrenOf(tx, ownerId, 'planMealItems', 'planMealId', meals.map((row) => row.id))

    // Alt kayıtlar üsttekilerden önce silinir.
    const at = new Date().toISOString()
    const all: [Name, Row[]][] = [['planMealItems', items], ['planMeals', meals], ...records, ['clients', client ? [client] : []]]
    for (const [name, rows] of all) await writer.remove(name, rows, () => ({ at }))
    await writer.finish()

    const erased = await eraseHistory(tx, ownerId, id, all.flatMap(([, rows]) => rows.map((row) => row.id)))
    if (client || erased > 0) await recordEvent(tx, await authIdOf(tx, ownerId), 'client_erased')
  })
}

async function wasDeleted(tx: Tx, ownerId: string, id: string): Promise<boolean> {
  const c = t.recordChanges
  const rows = await tx.select({ id: c.recordId }).from(c).where(and(eq(c.ownerId, ownerId), eq(c.collection, 'clients'), eq(c.recordId, id), c.deleted)).limit(1)
  return rows.length > 0
}

/** Geçmişteki içeriği boşaltır; boşaltılan satır sayısını döndürür. */
async function eraseHistory(tx: Tx, ownerId: string, clientId: string, ids: string[]): Promise<number> {
  const c = t.recordChanges
  const field = (name: string) => sql<string>`${c.previous}->>${sql.raw(`'${name}'`)}`
  /** Daha önce silinmiş plan ve öğünler yalnızca geçmişten bulunur. */
  const past = async (collection: Name, parent: string, parentIds: string[]) =>
    (await tx.selectDistinct({ id: c.recordId }).from(c).where(and(eq(c.ownerId, ownerId), eq(c.collection, collection), inArray(field(parent), parentIds)))).map((row) => row.id)
  const plans = await past('mealPlans', 'clientId', [clientId])
  const meals = await past('planMeals', 'mealPlanId', [...plans, ...ids])
  const result = await tx
    .update(c)
    .set({ previous: null })
    .where(
      and(
        eq(c.ownerId, ownerId),
        isNotNull(c.previous),
        or(
          inArray(c.recordId, [clientId, ...ids, ...plans, ...meals]),
          eq(field('clientId'), clientId),
          inArray(field('mealPlanId'), [...plans, ...ids]),
          inArray(field('planMealId'), [...meals, ...ids]),
        ),
      ),
    )
  return result.rowCount ?? 0
}
