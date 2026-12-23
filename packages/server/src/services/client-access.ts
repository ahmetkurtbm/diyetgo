/** Diyetisyenin danışana ekran açması: davet bağlantısı, erişimi kapatma ve planı paylaşma. */
import { and, eq, isNull, sql } from 'drizzle-orm'
import { createHash, randomBytes } from 'node:crypto'
import type { Db } from '../db/client'
import { appointmentRequests, clientAccess, clients, mealPlans, planShares } from '../db/schema'
import { ApiError } from '../errors'

export const INVITE_DAYS = 7

export type ClientAccessInfo =
  | { state: 'none' | 'revoked' }
  | { state: 'invited'; expiresAt: string }
  | { state: 'connected'; email: string; connectedAt: string }

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')
const iso = (value: string) => new Date(value).toISOString()

async function activeClient(db: Db, ownerId: string, clientId: string) {
  const [client] = await db.select({ archivedAt: clients.archivedAt }).from(clients).where(and(eq(clients.ownerId, ownerId), eq(clients.id, clientId)))
  if (!client) throw new ApiError('not_found', 'Danışan henüz sunucuya ulaşmamış. Birkaç saniye sonra yeniden deneyin.')
  return client
}

export async function accessOf(db: Db, ownerId: string, clientId: string): Promise<ClientAccessInfo> {
  const [row] = await db.select().from(clientAccess).where(and(eq(clientAccess.ownerId, ownerId), eq(clientAccess.clientId, clientId)))
  if (!row) return { state: 'none' }
  if (row.revokedAt) return { state: 'revoked' }
  if (row.authId) return { state: 'connected', email: row.email!, connectedAt: iso(row.connectedAt!) }
  return Date.parse(row.tokenExpiresAt!) > Date.now() ? { state: 'invited', expiresAt: iso(row.tokenExpiresAt!) } : { state: 'none' }
}

/** Yeni bağlantı üretir; bağlanılmamış önceki bağlantı geçersiz olur. Anahtar yalnızca bu yanıtta görünür. */
export async function inviteClient(db: Db, ownerId: string, clientId: string): Promise<{ token: string; expiresAt: string }> {
  if ((await activeClient(db, ownerId, clientId)).archivedAt) throw new ApiError('restricted', 'Arşivdeki danışan davet edilemez.')
  const token = randomBytes(32).toString('hex')
  const fresh = {
    tokenHash: hashToken(token),
    tokenExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000).toISOString(),
    authId: null,
    email: null,
    connectedAt: null,
    revokedAt: null,
  }
  const written = await db
    .insert(clientAccess)
    .values({ ownerId, clientId, ...fresh })
    .onConflictDoUpdate({
      target: [clientAccess.ownerId, clientAccess.clientId],
      set: { ...fresh, updatedAt: sql`now()` },
      // Bağlı danışanın erişimi yanlışlıkla düşmesin.
      setWhere: sql`${clientAccess.authId} is null or ${clientAccess.revokedAt} is not null`,
    })
    .returning({ id: clientAccess.id })
  if (written.length === 0) throw new ApiError('restricted', 'Danışan zaten bağlı. Yeni bağlantı için önce erişimi kapatın.')
  return { token, expiresAt: fresh.tokenExpiresAt }
}

export async function revokeClient(db: Db, ownerId: string, clientId: string): Promise<void> {
  await db.delete(appointmentRequests).where(and(eq(appointmentRequests.ownerId, ownerId), eq(appointmentRequests.clientId, clientId)))
  await db
    .update(clientAccess)
    .set({ tokenHash: null, tokenExpiresAt: null, revokedAt: sql`now()`, updatedAt: sql`now()` })
    .where(and(eq(clientAccess.ownerId, ownerId), eq(clientAccess.clientId, clientId), isNull(clientAccess.revokedAt)))
}

/** Paylaşım yalnızca yapıldığı danışan için geçerlidir. */
export const sharedWith = and(eq(planShares.mealPlanId, mealPlans.id), eq(planShares.clientId, mealPlans.clientId))

export async function planShare(db: Db, ownerId: string, planId: string): Promise<{ shared: boolean; access: ClientAccessInfo['state'] }> {
  const [plan] = await db
    .select({ clientId: mealPlans.clientId, sharedAt: planShares.sharedAt })
    .from(mealPlans)
    .leftJoin(planShares, sharedWith)
    .where(and(eq(mealPlans.ownerId, ownerId), eq(mealPlans.id, planId)))
  if (!plan) throw new ApiError('not_found', 'Plan henüz sunucuya ulaşmamış. Birkaç saniye sonra yeniden deneyin.')
  return { shared: plan.sharedAt !== null, access: (await accessOf(db, ownerId, plan.clientId)).state }
}

export async function setPlanShare(db: Db, ownerId: string, planId: string, shared: boolean): Promise<void> {
  if (!shared) {
    await db.delete(planShares).where(and(eq(planShares.ownerId, ownerId), eq(planShares.mealPlanId, planId)))
    return
  }
  const [plan] = await db.select({ archivedAt: mealPlans.archivedAt, clientId: mealPlans.clientId }).from(mealPlans).where(and(eq(mealPlans.ownerId, ownerId), eq(mealPlans.id, planId)))
  if (!plan) throw new ApiError('not_found', 'Plan henüz sunucuya ulaşmamış. Birkaç saniye sonra yeniden deneyin.')
  if (plan.archivedAt) throw new ApiError('restricted', 'Arşivdeki plan paylaşılamaz.')
  const { clientId } = plan
  await db.insert(planShares).values({ ownerId, mealPlanId: planId, clientId }).onConflictDoUpdate({ target: planShares.mealPlanId, set: { clientId, sharedAt: sql`now()` }, setWhere: eq(planShares.ownerId, ownerId) })
}

/** Bu auth hesabı bir diyetisyene danışan olarak bağlanmış mı (erişimi sonradan kapatılsa da)? */
export async function isClientAccount(db: Db, authId: string): Promise<boolean> {
  return (await db.select({ id: clientAccess.id }).from(clientAccess).where(eq(clientAccess.authId, authId)).limit(1)).length > 0
}
