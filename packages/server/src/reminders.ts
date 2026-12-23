/** Canlıdaki zamanlanmış görev. Dışarıdan adresi yoktur, yalnızca Vercel çağırır (bkz. `build-vercel.mjs`). */
import { attachDatabasePool } from '@vercel/functions'
import { handleSchedule } from '@vercel/schedules'
import { createDb } from './db/client'
import { refreshDueBilling } from './services/billing'
import { iyzicoFromEnv } from './services/iyzico'
import { createPush, SITE_URL } from './services/push'
import { sendReminders } from './services/reminders'

// `env.ts` yerel .env dosyasını arar; paketlenmiş işlevde kullanılamaz.
const { DATABASE_URL, SIGNING_SECRET } = process.env
if (!DATABASE_URL || !SIGNING_SECRET) throw new Error('DATABASE_URL veya SIGNING_SECRET eksik.')

const db = createDb(DATABASE_URL)
db.$client.on('error', (error) => console.error('Boştaki veritabanı bağlantısı kapandı:', error.message))
attachDatabasePool(db.$client)
const push = createPush(SIGNING_SECRET.trim(), SITE_URL)

const iyzico = iyzicoFromEnv(process.env)

export const POST = handleSchedule(async () => {
  console.log(`Hatırlatılan randevu: ${await sendReminders(db, push)}`)
  if (iyzico) console.log(`Sorulan abonelik: ${await refreshDueBilling(db, iyzico)}`)
})
