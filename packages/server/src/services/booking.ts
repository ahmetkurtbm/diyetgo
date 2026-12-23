/** İnternetten randevu: danışan boş saat ister, diyetisyen onaylayınca randevu oluşur. */
import { addDays, appointmentsOverlap, bookingSettingsSchema, DEFAULT_BOOKING, findAppointmentConflicts, istanbulDateOf, istanbulTimeOf, istanbulTimeToUtc, type BookingSettings } from '@diyetgo/shared'
import { and, asc, eq, gt, isNull, lt, ne, sql } from 'drizzle-orm'
import { randomUUID } from 'node:crypto'
import type { Db } from '../db/client'
import * as t from '../db/schema'
import { ApiError, parse } from '../errors'
import { notify, type Push } from './push'
import { createWriter, lockAccount, toRecord, type Tx } from './records'

/** Danışanın görebildiği gün sayısı. */
export const BOOKING_DAYS = 30
const MAX_PENDING = 3
const REQUESTS_PATH = '/appointments'
const r = t.appointmentRequests

type Slot = { startsAt: string; endsAt: string }

/** Çalışma saatlerindeki dolu olmayan başlangıç zamanları. */
export function freeSlots({ enabled, hours, slotMinutes, noticeHours }: BookingSettings, busy: Slot[], now: Date): Slot[] {
  if (!enabled) return []
  const earliest = now.getTime() + noticeHours * 3_600_000
  const today = istanbulDateOf(now)
  const slots: Slot[] = []
  for (let i = 0; i <= BOOKING_DAYS; i++) {
    const date = addDays(today, i)
    const day = new Date(`${date}T00:00:00Z`).getUTCDay() || 7
    for (const range of hours.filter((h) => h.day === day).sort((a, b) => a.start.localeCompare(b.start))) {
      const [from, to] = [range.start, range.end].map((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))) as [number, number]
      for (let minute = from; minute + slotMinutes <= to; minute += slotMinutes) {
        const startsAt = istanbulTimeToUtc(date, Math.floor(minute / 60), minute % 60)
        const slot = { startsAt, endsAt: new Date(Date.parse(startsAt) + slotMinutes * 60_000).toISOString() }
        if (Date.parse(startsAt) > earliest && !busy.some((b) => appointmentsOverlap(b, slot))) slots.push(slot)
      }
    }
  }
  return slots
}

export async function bookingSettings(db: Db | Tx, ownerId: string): Promise<BookingSettings> {
  const b = t.bookingSettings
  const [row] = await db.select({ enabled: b.enabled, slotMinutes: b.slotMinutes, noticeHours: b.noticeHours, hours: b.hours }).from(b).where(eq(b.ownerId, ownerId))
  return row ? bookingSettingsSchema.parse(row) : DEFAULT_BOOKING
}

export async function saveBookingSettings(db: Db, ownerId: string, body: unknown): Promise<BookingSettings> {
  const settings = parse(bookingSettingsSchema, body)
  await db.insert(t.bookingSettings).values({ ownerId, ...settings }).onConflictDoUpdate({ target: t.bookingSettings.ownerId, set: { ...settings, updatedAt: sql`now()` } })
  return settings
}

export async function slotsFor(db: Db | Tx, ownerId: string): Promise<Slot[]> {
  const settings = await bookingSettings(db, ownerId)
  if (!settings.enabled) return []
  const a = t.appointments
  const until = sql`now() + make_interval(days => ${BOOKING_DAYS + 1})`
  const taken = await db
    .select({ startsAt: a.startsAt, endsAt: a.endsAt })
    .from(a)
    .where(and(eq(a.ownerId, ownerId), ne(a.status, 'cancelled'), gt(a.endsAt, sql`now()`), lt(a.startsAt, until)))
  const waiting = await db.select({ startsAt: r.startsAt, endsAt: r.endsAt }).from(r).where(and(eq(r.ownerId, ownerId), isNull(r.declinedAt), gt(r.endsAt, sql`now()`)))
  return freeSlots(settings, [...taken, ...waiting].map((row) => toRecord(row) as unknown as Slot), new Date())
}

const time = (instant: string) => `${istanbulDateOf(instant).split('-').reverse().slice(0, 2).join('.')} ${istanbulTimeOf(instant)}`

type Target = { ownerId: string; clientId: string; dietitianAuthId: string }

export async function requestAppointment(db: Db, push: Push | null, { ownerId, clientId, dietitianAuthId }: Target, startsAt: string): Promise<void> {
  const id = await db.transaction(async (tx) => {
    // Aynı saati aynı anda isteyen iki danışandan biri "dolu" yanıtı alır.
    await lockAccount(tx, ownerId)
    const slot = (await slotsFor(tx, ownerId)).find((s) => s.startsAt === new Date(startsAt).toISOString())
    if (!slot) throw new ApiError('conflict', 'Bu saat az önce doldu veya artık uygun değil. Başka bir saat seçin.')
    const pending = await tx.select({ id: r.id }).from(r).where(and(eq(r.ownerId, ownerId), eq(r.clientId, clientId), isNull(r.declinedAt), gt(r.startsAt, sql`now()`)))
    if (pending.length >= MAX_PENDING) throw new ApiError('restricted', 'Onay bekleyen istekleriniz var. Önce onların yanıtını bekleyin veya birini geri çekin.')
    const [row] = await tx.insert(r).values({ ownerId, clientId, ...slot }).returning({ id: r.id })
    return row!.id
  })
  await notify(db, push, dietitianAuthId, { title: 'Yeni randevu isteği', body: `${time(startsAt)} için onayınız bekleniyor.`, url: REQUESTS_PATH, tag: `request:${id}` })
}

/** Danışanın yaklaşan istekleri; yanıtlanan istek onaylandıysa randevuya dönüşmüştür. */
export async function requestsOfClient(db: Db, ownerId: string, clientId: string) {
  const rows = await db
    .select({ id: r.id, startsAt: r.startsAt, endsAt: r.endsAt, declinedAt: r.declinedAt })
    .from(r)
    .where(and(eq(r.ownerId, ownerId), eq(r.clientId, clientId), gt(r.startsAt, sql`now()`)))
    .orderBy(asc(r.startsAt))
  return rows.map(({ declinedAt, ...row }) => ({ ...toRecord(row), declined: declinedAt !== null }))
}

export async function withdrawRequest(db: Db, ownerId: string, clientId: string, id: string): Promise<void> {
  const removed = await db.delete(r).where(and(eq(r.id, id), eq(r.ownerId, ownerId), eq(r.clientId, clientId))).returning({ id: r.id })
  if (removed.length === 0) throw new ApiError('not_found', 'Bu istek yanıtlanmış veya geri çekilmiş. Sayfayı yenileyin.')
}

export async function pendingRequests(db: Db, ownerId: string) {
  await db.delete(r).where(and(eq(r.ownerId, ownerId), lt(r.startsAt, sql`now()`)))
  const rows = await db.select({ id: r.id, clientId: r.clientId, startsAt: r.startsAt, endsAt: r.endsAt }).from(r).where(and(eq(r.ownerId, ownerId), isNull(r.declinedAt))).orderBy(asc(r.startsAt))
  return rows.map(toRecord)
}

export async function decideRequest(db: Db, push: Push | null, ownerId: string, id: string, accept: boolean): Promise<void> {
  const decided = await db.transaction(async (tx) => {
    const writer = createWriter(tx, ownerId, await lockAccount(tx, ownerId))
    const [request] = await tx.select().from(r).where(and(eq(r.id, id), eq(r.ownerId, ownerId), isNull(r.declinedAt))).for('update')
    if (!request) throw new ApiError('not_found', 'Bu istek geri çekilmiş veya yanıtlanmış.')
    if (!accept) {
      await tx.update(r).set({ declinedAt: sql`now()`, updatedAt: sql`now()` }).where(eq(r.id, id))
      return request
    }
    const [client] = await tx.select({ archivedAt: t.clients.archivedAt }).from(t.clients).where(and(eq(t.clients.ownerId, ownerId), eq(t.clients.id, request.clientId)))
    if (!client || client.archivedAt) throw new ApiError('restricted', 'Arşivlenmiş danışana yeni randevu eklenemez.')
    const slot = toRecord({ startsAt: request.startsAt, endsAt: request.endsAt }) as unknown as Slot
    const a = t.appointments
    const nearby = await tx.select().from(a).where(and(eq(a.ownerId, ownerId), lt(a.startsAt, slot.endsAt), gt(a.endsAt, slot.startsAt)))
    if (findAppointmentConflicts(slot, nearby).length > 0) throw new ApiError('conflict', 'Bu saat başka bir randevuyla çakışıyor. İsteği reddedip danışana başka saat önerin.')
    const at = new Date().toISOString()
    await writer.put('appointments', [{ id: randomUUID(), clientId: request.clientId, ...slot, status: 'scheduled', notes: null, createdAt: at, updatedAt: at }], () => ({ at }))
    await writer.finish()
    await tx.delete(r).where(eq(r.id, id))
    return request
  })
  const authId = await clientAuthId(db, ownerId, decided.clientId)
  if (!authId) return
  const when = time(decided.startsAt)
  await notify(db, push, authId, {
    title: accept ? 'Randevunuz onaylandı' : 'Randevu isteğiniz onaylanmadı',
    body: accept ? `${when} randevunuz kesinleşti.` : `${when} uygun değil. Başka bir saat seçebilirsiniz.`,
    url: '/danisan',
    tag: `request:${id}`,
  })
}

async function clientAuthId(db: Db, ownerId: string, clientId: string): Promise<string | null> {
  const c = t.clientAccess
  const [row] = await db.select({ authId: c.authId }).from(c).where(and(eq(c.ownerId, ownerId), eq(c.clientId, clientId), isNull(c.revokedAt)))
  return row?.authId ?? null
}
