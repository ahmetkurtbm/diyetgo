/** Yaklaşan randevuyu diyetisyene ve bağlı danışana bir kez hatırlatır. Zamanlanmış görev çağırır. */
import { istanbulTimeOf } from '@diyetgo/shared'
import { and, eq, gt, isNull, lte, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import { appointmentReminders, appointments as a, clientAccess as c, users } from '../db/schema'
import { notify, type Push } from './push'

/** Görev 15 dakikada bir, 15 dakikaya kadar gecikmeyle çalışır; hatırlatma randevudan en az 45 dakika önce gider. */
const LEAD_MINUTES = 75
const BATCH = 20

export async function sendReminders(db: Db, push: Push | null): Promise<number> {
  if (!push) return 0
  const due = await db
    .select({ id: a.id, startsAt: a.startsAt, dietitian: users.authId, client: c.authId })
    .from(a)
    .innerJoin(users, eq(users.id, a.ownerId))
    .leftJoin(c, and(eq(c.ownerId, a.ownerId), eq(c.clientId, a.clientId), isNull(c.revokedAt)))
    .where(and(eq(a.status, 'scheduled'), gt(a.startsAt, sql`now()`), lte(a.startsAt, sql`now() + make_interval(mins => ${LEAD_MINUTES})`)))
  let sent = 0
  for (let i = 0; i < due.length; i += BATCH) {
    await Promise.all(
      due.slice(i, i + BATCH).map(async ({ id, startsAt, dietitian, client }) => {
        // Görev iki kez veya üst üste çalışırsa satırı yalnızca biri ekler. Randevu ertelenirse yeniden hatırlatılır.
        const claimed = await db.insert(appointmentReminders).values({ appointmentId: id, startsAt }).onConflictDoNothing().returning({ id: appointmentReminders.appointmentId })
        if (claimed.length === 0) return
        sent++
        const instant = new Date(startsAt).toISOString()
        // Etiket, uygulama açıkken gösterilen hatırlatmayla aynıdır; ikisi üst üste yığılmaz.
        const message = { title: 'Randevunuz yaklaşıyor', body: `Saat ${istanbulTimeOf(instant)}`, tag: `${id}:hour_before:${instant}` }
        await Promise.all([notify(db, push, dietitian, { ...message, url: '/appointments' }), client ? notify(db, push, client, { ...message, url: '/danisan' }) : null])
      }),
    )
  }
  await db.delete(appointmentReminders).where(lte(appointmentReminders.startsAt, sql`now() - interval '2 days'`))
  return sent
}
