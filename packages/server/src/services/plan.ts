/**
 * Abonelik: her hesap deneme süresiyle başlar. Süre bitince kayıtlar okunur ve silinebilir ama
 * değiştirilemez; hiçbiri kendiliğinden silinmez.
 */
import { PLAN_EXPIRED_MESSAGE, type Plan } from '@diyetgo/shared'
import { eq, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import { subscriptions } from '../db/schema'
import { ApiError } from '../errors'

export const TRIAL_DAYS = 14
/** Süre bitmeden çevrimdışı yapılmış değişiklikler bu kadar gün içinde ulaşabilir. */
export const GRACE_DAYS = 3

const DAY_MS = 86_400_000

/** `PLAN_PRICE_TRY` değeri: boşsa abonelik kapalıdır (`undefined`), geçersizse `null`. */
export function parsePlanPrice(value: string | undefined): number | null | undefined {
  if (!value?.trim()) return undefined
  const price = Number(value)
  return Number.isFinite(price) && price > 0 ? price : null
}

/** Hesabın planı. İlk sorguda deneme süresi başlar. */
export async function planFor(db: Db, authId: string, monthlyPriceTry: number): Promise<Plan> {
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
  return { status, endsAt: new Date(Math.max(trialEnds, paidUntil)).toISOString(), monthlyPriceTry }
}

/** Süre ve tolerans dolmuşsa değişikliği reddeder. */
export async function assertWritable(db: Db, authId: string, monthlyPriceTry: number | undefined): Promise<void> {
  if (monthlyPriceTry === undefined) return
  const { endsAt } = await planFor(db, authId, monthlyPriceTry)
  if (Date.now() > Date.parse(endsAt) + GRACE_DAYS * DAY_MS) throw new ApiError('restricted', PLAN_EXPIRED_MESSAGE)
}
