/**
 * Telefon bildirimi (Web Push). Bildirimler kilit ekranında göründüğü için danışan adı veya sağlık
 * bilgisi taşımaz.
 */
import { and, asc, eq, inArray, sql } from 'drizzle-orm'
import { createECDH, hkdfSync } from 'node:crypto'
import { sendNotification } from 'web-push'
import { z } from 'zod'
import type { Db } from '../db/client'
import { pushSubscriptions } from '../db/schema'
import { pgErrorCode } from '../errors'

export type PushMessage = { title: string; body: string; url: string; tag: string }
type Subscription = { endpoint: string; p256dh: string; auth: string }
/** `send` bildirim sunucusunun HTTP durumunu döndürür. */
export type Push = { publicKey: string; send: (to: Subscription, message: PushMessage) => Promise<number> }

/** Bildirim sunucuları göndereni bu adresle tanır. */
export const SITE_URL = 'https://diyetgo-panel.vercel.app'
/** API projesinin kendi adresi; ödeme formu site adresinden ayrı burada açılır. */
export const API_URL = 'https://diyetgo-app.vercel.app'

const MAX_DEVICES = 10
const TIMEOUT_MS = 4000
const TTL_SECONDS = 3600
/** Tarayıcıların bildirim sunucuları. Başka adrese istek atılmaz; yoksa sunucuya istenen adres açtırılabilirdi. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/]

export const subscriptionSchema = z.object({
  endpoint: z
    .string()
    .max(1000)
    .refine((value) => {
      try {
        const url = new URL(value)
        return url.protocol === 'https:' && url.port === '' && !url.username && !url.password && PUSH_HOSTS.some((host) => host.test(url.hostname))
      } catch {
        return false
      }
    }, 'Bu tarayıcının bildirim adresi desteklenmiyor.'),
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{87}=?$/), auth: z.string().regex(/^[\w-]{22}(==)?$/) }),
})

/** Bildirim anahtarı imza anahtarından türetilir; ayrıca saklanması gereken bir sır oluşmaz. */
export function vapidKeys(secret: string) {
  const privateKey = Buffer.from(hkdfSync('sha256', secret, 'diyetgo', 'web-push-vapid-v1', 32))
  const curve = createECDH('prime256v1')
  curve.setPrivateKey(privateKey)
  return { privateKey: privateKey.toString('base64url'), publicKey: curve.getPublicKey().toString('base64url') }
}

export function createPush(secret: string, subject: string): Push {
  const vapidDetails = { subject, ...vapidKeys(secret) }
  return {
    publicKey: vapidDetails.publicKey,
    async send({ endpoint, p256dh, auth }, message) {
      try {
        const { statusCode } = await sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(message), { vapidDetails, timeout: TIMEOUT_MS, TTL: TTL_SECONDS, urgency: 'high' })
        return statusCode
      } catch (error) {
        const status = (error as { statusCode?: unknown }).statusCode
        return typeof status === 'number' ? status : 0
      }
    },
  }
}

/** Cihaz başka hesapla açıldıysa bildirimleri yeni hesaba geçer. */
export async function saveSubscription(db: Db, authId: string, { endpoint, keys }: z.infer<typeof subscriptionSchema>): Promise<void> {
  const s = pushSubscriptions
  const values = { authId, endpoint, p256dh: keys.p256dh, auth: keys.auth }
  await db.insert(s).values(values).onConflictDoUpdate({ target: s.endpoint, set: { ...values, updatedAt: sql`now()` } })
  const devices = await db.select({ id: s.id }).from(s).where(eq(s.authId, authId)).orderBy(asc(s.updatedAt))
  const extra = devices.slice(0, Math.max(0, devices.length - MAX_DEVICES)).map((d) => d.id)
  if (extra.length > 0) await db.delete(s).where(inArray(s.id, extra))
}

export async function removeSubscription(db: Db, authId: string, endpoint: string): Promise<void> {
  await db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.authId, authId), eq(pushSubscriptions.endpoint, endpoint)))
}

/** Kişinin bütün cihazlarına gönderir. Bildirim gitmese de asıl işlem başarılıdır; hata fırlatmaz. */
export async function notify(db: Db, push: Push | null, authId: string, message: PushMessage): Promise<void> {
  if (!push) return
  try {
    const devices = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.authId, authId))
    const results = await Promise.all(devices.map(async (device) => ({ id: device.id, status: await push.send(device, message) })))
    // 404 ve 410: izin kaldırılmış; 403: abonelik eski bir anahtarla yapılmış.
    const gone = results.filter((r) => [403, 404, 410].includes(r.status)).map((r) => r.id)
    if (gone.length > 0) await db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone))
    const failed = results.filter((r) => !gone.includes(r.id) && (r.status < 200 || r.status > 299))
    if (failed.length > 0) console.error(`Bildirim gönderilemedi: ${failed.map((r) => r.status).join(', ')}`)
  } catch (error) {
    console.error('Bildirim gönderilemedi:', pgErrorCode(error) ?? (error instanceof Error ? error.name : 'bilinmeyen hata'))
  }
}
