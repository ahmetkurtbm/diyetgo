/** Randevunun görüntülü görüşme bağlantısı. Diyetisyenin kendi Meet veya Zoom adresidir. */
import { meetingUrlSchema } from '@diyetgo/shared'
import { and, desc, eq, gt, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client'
import { appointmentMeetings as m, appointments as a } from '../db/schema'
import { ApiError, parse } from '../errors'

const bodySchema = z.object({ url: meetingUrlSchema.nullable() })

/** Yakın ve gelecek randevuların bağlantıları; `lastUrl` yeni randevuda öneri olarak gösterilir. */
export async function meetingsOf(db: Db, ownerId: string): Promise<{ urls: Record<string, string>; lastUrl: string | null }> {
  const rows = await db
    .select({ id: m.appointmentId, url: m.url })
    .from(m)
    .innerJoin(a, eq(a.id, m.appointmentId))
    .where(and(eq(m.ownerId, ownerId), gt(a.endsAt, sql`now() - interval '1 day'`)))
  const [last] = await db.select({ url: m.url }).from(m).where(eq(m.ownerId, ownerId)).orderBy(desc(m.updatedAt)).limit(1)
  return { urls: Object.fromEntries(rows.map((row) => [row.id, row.url])), lastUrl: last?.url ?? null }
}

export async function setMeeting(db: Db, ownerId: string, appointmentId: string, body: unknown): Promise<void> {
  const { url } = parse(bodySchema, body)
  if (url === null) {
    await db.delete(m).where(and(eq(m.ownerId, ownerId), eq(m.appointmentId, appointmentId)))
    return
  }
  const [appointment] = await db.select({ id: a.id }).from(a).where(and(eq(a.ownerId, ownerId), eq(a.id, appointmentId)))
  if (!appointment) throw new ApiError('not_found', 'Randevu henüz sunucuya ulaşmamış. Birkaç saniye sonra yeniden deneyin.')
  await db.insert(m).values({ ownerId, appointmentId, url }).onConflictDoUpdate({ target: m.appointmentId, set: { url, updatedAt: sql`now()` }, setWhere: eq(m.ownerId, ownerId) })
}
