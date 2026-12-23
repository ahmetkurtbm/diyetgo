/**
 * Danışanın gördüğü veriler. Her sorgu, danışanın bağlı olduğu diyetisyene ve danışan kaydına göre
 * süzülür. İç notlar gönderilmez: danışan, ölçüm ve randevu notları hiç; plan ve öğün notları yalnızca
 * metnin kendisi olduğu serbest menüde.
 */
import { istanbulDateOf, measurementInputSchema, type MealPlan } from '@diyetgo/shared'
import { and, asc, desc, eq, gt, gte, inArray, isNull, sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import type { Db } from '../db/client'
import * as t from '../db/schema'
import { ApiError, parse } from '../errors'
import type { GateUser } from '../identity'
import { bookingSettings, requestsOfClient } from './booking'
import { hashToken, revokeClient, sharedWith } from './client-access'
import { createWriter, lockAccount, toRecord, type Row } from './records'

export type Connection = { id: string; ownerId: string; clientId: string; dietitianAuthId: string; dietitianName: string; clientName: string }

/** Danışanın kendi girdiği ölçümün notu; diyetisyen kaynağını görür. */
export const CLIENT_MEASUREMENT_NOTE = 'Danışan girdi.'
const PAST_DAYS = 180

const connectionFields = {
  id: t.clientAccess.id,
  ownerId: t.clientAccess.ownerId,
  clientId: t.clientAccess.clientId,
  dietitianAuthId: t.users.authId,
  dietitianName: t.users.name,
  clientName: sql<string>`${t.clients.firstName} || ' ' || ${t.clients.lastName}`,
}

/** Erişimi açık bağlantılar; arşivlenen danışanınki kapalı sayılır. */
export async function connectionsOf(db: Db, authId: string): Promise<Connection[]> {
  return db
    .select(connectionFields)
    .from(t.clientAccess)
    .innerJoin(t.users, eq(t.users.id, t.clientAccess.ownerId))
    .innerJoin(t.clients, eq(t.clients.id, t.clientAccess.clientId))
    .where(and(eq(t.clientAccess.authId, authId), isNull(t.clientAccess.revokedAt), isNull(t.clients.archivedAt)))
    .orderBy(desc(t.clientAccess.connectedAt))
}

export async function connectionFor(db: Db, authId: string, id: string): Promise<Connection> {
  const connection = (await connectionsOf(db, authId)).find((c) => c.id === id)
  if (!connection) throw new ApiError('not_found', 'Diyetisyeniniz erişimi kapatmış olabilir.')
  return connection
}

const validInvite = (token: string) => and(eq(t.clientAccess.tokenHash, hashToken(token)), gt(t.clientAccess.tokenExpiresAt, sql`now()`), isNull(t.clientAccess.revokedAt))
const INVALID_INVITE = 'Bu davet bağlantısı kullanılmış veya süresi dolmuş. Diyetisyeninizden yeni bağlantı isteyin.'

/** Bağlanmadan önce gösterilen bilgi. Danışanın adı verilmez: bağlantı yanlış kişiye gitmiş olabilir. */
export async function inviteInfo(db: Db, token: string): Promise<{ dietitianName: string }> {
  const [row] = await db.select({ dietitianName: t.users.name }).from(t.clientAccess).innerJoin(t.users, eq(t.users.id, t.clientAccess.ownerId)).where(validInvite(token))
  if (!row) throw new ApiError('not_found', INVALID_INVITE)
  return row
}

export async function acceptInvite(db: Db, user: GateUser, token: string): Promise<{ id: string }> {
  const [own] = await db.select({ id: t.clientAccess.id }).from(t.clientAccess).innerJoin(t.users, eq(t.users.id, t.clientAccess.ownerId)).where(and(validInvite(token), eq(t.users.authId, user.authId)))
  if (own) throw new ApiError('restricted', 'Bu bağlantı danışanınız içindir. Danışanınıza gönderin; kendi hesabınızla kullanmayın.')
  // Aynı bağlantıyı aynı anda açan iki kişiden yalnızca biri bağlanır.
  const [row] = await db
    .update(t.clientAccess)
    .set({ authId: user.authId, email: user.email, connectedAt: sql`now()`, tokenHash: null, tokenExpiresAt: null, updatedAt: sql`now()` })
    .where(validInvite(token))
    .returning({ id: t.clientAccess.id })
  if (!row) throw new ApiError('not_found', INVALID_INVITE)
  return row
}

/** Danışan bağlantıyı kendisi kapatır. */
export async function leave(db: Db, connection: Connection): Promise<void> {
  await revokeClient(db, connection.ownerId, connection.clientId)
}

export async function portalData(db: Db, { ownerId, clientId, dietitianName, clientName }: Connection) {
  const planRows = await db
    .select({ plan: t.mealPlans })
    .from(t.mealPlans)
    .innerJoin(t.planShares, sharedWith)
    .where(and(eq(t.mealPlans.ownerId, ownerId), eq(t.mealPlans.clientId, clientId), isNull(t.mealPlans.archivedAt)))
    .orderBy(desc(t.mealPlans.startDate))
  const plans = planRows.map(({ plan }) => toRecord(plan) as unknown as MealPlan)
  const textPlans = new Set(plans.filter((p) => p.kind === 'text').map((p) => p.id))
  const planIds = plans.map((p) => p.id)

  const mealRows = planIds.length === 0 ? [] : await db.select().from(t.planMeals).where(and(eq(t.planMeals.ownerId, ownerId), inArray(t.planMeals.mealPlanId, planIds)))
  const meals = mealRows.map((row) => ({ ...toRecord(row), notes: textPlans.has(row.mealPlanId) ? row.notes : null }))
  const items =
    meals.length === 0 ? [] : (await db.select().from(t.planMealItems).where(and(eq(t.planMealItems.ownerId, ownerId), inArray(t.planMealItems.planMealId, meals.map((m) => m.id))))).map(toRecord)
  const foodIds = [...new Set(items.map((i) => i.foodId as string))]
  const f = t.foods
  const foods =
    foodIds.length === 0
      ? []
      : await db.select({ id: f.id, name: f.name, brand: f.brand, baseUnit: f.baseUnit, portionLabel: f.portionLabel, portionAmount: f.portionAmount }).from(f).where(and(eq(f.ownerId, ownerId), inArray(f.id, foodIds)))
  const typeIds = [...new Set(meals.map((m) => (m as unknown as { mealTypeId: string }).mealTypeId))]
  const mealTypes = typeIds.length === 0 ? [] : await db.select({ id: t.mealTypes.id, name: t.mealTypes.name, sortOrder: t.mealTypes.sortOrder }).from(t.mealTypes).where(and(eq(t.mealTypes.ownerId, ownerId), inArray(t.mealTypes.id, typeIds)))

  const m = t.measurements
  const measurements = await db
    .select({ id: m.id, measuredOn: m.measuredOn, weightKg: m.weightKg, waistCm: m.waistCm, hipCm: m.hipCm, bodyFatPct: m.bodyFatPct })
    .from(m)
    .where(and(eq(m.ownerId, ownerId), eq(m.clientId, clientId)))
    .orderBy(asc(m.measuredOn), asc(m.createdAt))
  const a = t.appointments
  const appointments = await db
    .select({ id: a.id, startsAt: a.startsAt, endsAt: a.endsAt, status: a.status, meetingUrl: t.appointmentMeetings.url })
    .from(a)
    .leftJoin(t.appointmentMeetings, eq(t.appointmentMeetings.appointmentId, a.id))
    .where(and(eq(a.ownerId, ownerId), eq(a.clientId, clientId), gte(a.startsAt, sql`now() - make_interval(days => ${PAST_DAYS})`)))
    .orderBy(asc(a.startsAt))
  return {
    dietitianName,
    clientName,
    plans: plans.map((p) => ({ ...p, notes: p.kind === 'text' ? p.notes : null })),
    meals,
    items,
    foods,
    mealTypes,
    measurements,
    appointments: appointments.map((row) => toRecord(row)),
    canBook: (await bookingSettings(db, ownerId)).enabled,
    requests: await requestsOfClient(db, ownerId, clientId),
  }
}

/** Danışan bugünkü kilosunu yazar; aynı gün yeniden yazarsa kendi kaydı düzelir, diyetisyeninkine dokunulmaz. */
export async function addWeight(db: Db, { ownerId, clientId }: Connection, weightKg: unknown): Promise<void> {
  const today = istanbulDateOf(new Date())
  const input = parse(measurementInputSchema, { clientId, measuredOn: today, weightKg, heightCm: null, waistCm: null, hipCm: null, thighCm: null, bodyFatPct: null, notes: CLIENT_MEASUREMENT_NOTE })
  await db.transaction(async (tx) => {
    const writer = createWriter(tx, ownerId, await lockAccount(tx, ownerId))
    const m = t.measurements
    const [own] = await tx.select().from(m).where(and(eq(m.ownerId, ownerId), eq(m.clientId, clientId), eq(m.measuredOn, today), eq(m.notes, CLIENT_MEASUREMENT_NOTE)))
    const at = new Date().toISOString()
    const row: Row = { ...input, id: own?.id ?? randomUUID(), createdAt: own ? new Date(own.createdAt).toISOString() : at, updatedAt: at }
    await writer.put('measurements', [row], () => ({ at }))
    await writer.finish()
  })
}
