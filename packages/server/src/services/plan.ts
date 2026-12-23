/**
 * Abonelik: her hesap deneme süresiyle başlar. Süre bitince kayıtlar okunur ve silinebilir ama
 * değiştirilemez; hiçbiri kendiliğinden silinmez.
 */
import { clientLimitMessage, PLAN_EXPIRED_MESSAGE, PLAN_PACKAGES, planPackage, type Plan } from '@diyetgo/shared'
import { and, count, eq, isNull, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import { clients, subscriptions } from '../db/schema'
import { ApiError } from '../errors'
import type { Tx } from './records'

export const TRIAL_DAYS = 14
/** Süre bitmeden çevrimdışı yapılmış değişiklikler bu kadar gün içinde ulaşabilir. */
export const GRACE_DAYS = 3
/** Çevrimdışı iki cihaz sınırı birlikte aşabilir; eşitleme bu kadar fazlayı kabul eder. */
export const CLIENT_TOLERANCE = 3

const DAY_MS = 86_400_000

/** Hesabın planı. İlk sorguda deneme süresi başlar. */
export async function planFor(db: Db, authId: string): Promise<Plan> {
  const find = async () => (await db.select().from(subscriptions).where(eq(subscriptions.authId, authId)))[0]
  let row = await find()
  if (!row) {
    // Aynı anda gelen iki istekten yalnızca biri ekler; ikisi de aynı satırı okur.
    await db.insert(subscriptions).values({ authId, trialEndsAt: sql`now() + make_interval(days => ${TRIAL_DAYS})` }).onConflictDoNothing()
    row = (await find())!
  }
  const trialEnds = Date.parse(row.trialEndsAt)
  const paidUntil = row.paidUntil ? Date.parse(row.paidUntil) : 0
  const status = paidUntil > Date.now() ? 'active' : trialEnds > Date.now() ? 'trial' : 'expired'
  // Paketi yazılmamış ödeme sınırsız sayılır; diyetisyen eksik bir kayıt yüzünden kısıtlanmaz.
  const paid = PLAN_PACKAGES.find(({ id }) => id === row.package)?.id ?? 'sinirsiz'
  return { status, endsAt: new Date(Math.max(trialEnds, paidUntil)).toISOString(), package: status === 'active' ? paid : null }
}

/** Süre ve tolerans dolmuşsa değişikliği reddeder. Paketin aktif danışan sınırını verir (`null`: sınırsız). */
export async function assertWritable(db: Db, authId: string): Promise<number | null> {
  const plan = await planFor(db, authId)
  if (Date.now() > Date.parse(plan.endsAt) + GRACE_DAYS * DAY_MS) throw new ApiError('restricted', PLAN_EXPIRED_MESSAGE)
  return planPackage(plan)?.clientLimit ?? null
}

/** `run` aktif danışan sayısını artırıp sınırı aşıyorsa işlemi geri alır. Zaten fazla danışanı olan hesap çalışmaya devam eder. */
export async function withinClientLimit<T>(tx: Tx, ownerId: string, limit: number | null, tolerance: number, run: () => Promise<T>): Promise<T> {
  if (limit === null) return run()
  const active = async () => (await tx.select({ total: count() }).from(clients).where(and(eq(clients.ownerId, ownerId), isNull(clients.archivedAt))))[0]!.total
  const before = await active()
  const result = await run()
  const after = await active()
  if (after > before && after > limit + tolerance) throw new ApiError('restricted', clientLimitMessage(limit))
  return result
}
