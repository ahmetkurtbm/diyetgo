/** Onay ve erişim kaydı. Danışan adı, kimliği veya sağlık verisi yazılmaz. */
import { and, desc, eq, ne, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import { accountEvents, users } from '../db/schema'
import { lockAccount, type Tx } from './records'

export type AccountEvent = typeof accountEvents.$inferInsert.event

/** Onay dışındaki kayıtlar bu süreden sonra silinir. */
const KEEP_YEARS = 2

export async function recordEvent(db: Db | Tx, authId: string, event: AccountEvent, detail: string | null = null): Promise<void> {
  await db.delete(accountEvents).where(and(ne(accountEvents.event, 'terms_accepted'), sql`${accountEvents.createdAt} < now() - make_interval(years => ${KEEP_YEARS})`))
  await db.insert(accountEvents).values({ authId, event, detail })
}

/** Hesabın auth kimliği; olaylar hesap silinse de kalsın diye bununla yazılır. */
export async function authIdOf(tx: Tx, ownerId: string): Promise<string> {
  const [user] = await tx.select({ authId: users.authId }).from(users).where(eq(users.id, ownerId))
  return user!.authId
}

/** En son onaylanan şart sürümü. */
export async function acceptedTerms(db: Db, authId: string): Promise<string | null> {
  const e = accountEvents
  const [row] = await db.select({ detail: e.detail }).from(e).where(and(eq(e.authId, authId), eq(e.event, 'terms_accepted'))).orderBy(desc(e.createdAt)).limit(1)
  return row?.detail ?? null
}

/** Aynı sürüm ikinci kez yazılmaz. */
export async function acceptTerms(db: Db, ownerId: string, authId: string, version: string): Promise<void> {
  await db.transaction(async (tx) => {
    // Aynı anda gelen iki onay sırayla işlenir.
    await lockAccount(tx, ownerId)
    const e = accountEvents
    const [row] = await tx.select({ id: e.id }).from(e).where(and(eq(e.authId, authId), eq(e.event, 'terms_accepted'), eq(e.detail, version))).limit(1)
    if (!row) await recordEvent(tx, authId, 'terms_accepted', version)
  })
}
