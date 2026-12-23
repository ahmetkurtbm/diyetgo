/** İnternetten randevu, görüşme bağlantısı ve bildirimler. */
import { DEFAULT_BOOKING, istanbulDateOf, istanbulTimeOf, type BookingSettings } from '@diyetgo/shared'
import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { ACCOUNT_HEADER, createApp } from '../app'
import { IDENTITY_HEADER, type GateUser } from '../identity'
import { ownerIdFor } from '../services/account'
import { freeSlots } from '../services/booking'
import { createPush, subscriptionSchema, vapidKeys, type PushMessage } from '../services/push'
import { sendReminders } from '../services/reminders'
import { db, resetDatabase } from '../test/db'
import { sign, TEST_SECRET } from '../test/session'

const sent: { endpoint: string; message: PushMessage }[] = []
let status = 201
const push = { publicKey: 'test', send: async ({ endpoint }: { endpoint: string }, message: PushMessage) => (sent.push({ endpoint, message }), status) }
const app = createApp(db, { signingSecret: TEST_SECRET, push })

beforeEach(async () => {
  await resetDatabase()
  sent.length = 0
  status = 201
})
afterAll(() => db.$client.end())

const everyDay: BookingSettings = { enabled: true, slotMinutes: 60, noticeHours: 0, hours: [1, 2, 3, 4, 5, 6, 7].map((day) => ({ day, start: '09:00', end: '12:00' })) }

async function person(name: string, dietitianAccount = false) {
  const user: GateUser = { authId: randomUUID(), name, email: `${randomUUID()}@example.com` }
  const identity = await sign(user)
  const ownerId = dietitianAccount ? await ownerIdFor(db, user) : ''
  const call = (method: 'get' | 'post' | 'delete', url: string, body?: object) => {
    const test = request(app)[method](url).set({ [IDENTITY_HEADER]: identity, ...(ownerId && { [ACCOUNT_HEADER]: ownerId }) })
    return body ? test.send(body) : test
  }
  return { user, call, ownerId }
}
const subscription = () => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`, keys: { p256dh: 'A'.repeat(87), auth: 'B'.repeat(22) } })

async function dietitian(settings: BookingSettings = everyDay) {
  const account = await person('Naz Diyetisyen', true)
  await account.call('post', '/api/booking', settings).expect(200)
  return account
}
async function clientOf({ ownerId, call }: Awaited<ReturnType<typeof dietitian>>) {
  const clientId = randomUUID()
  await db.$client.query("insert into clients (id, owner_id, first_name, last_name) values ($1, $2, 'Deniz', 'Kurgu')", [clientId, ownerId])
  const { token } = (await call('post', `/api/clients/${clientId}/access`).expect(200)).body
  const visitor = await person('Deniz Kurgu')
  const { id } = (await visitor.call('post', '/api/portal/accept', { token }).expect(200)).body
  const base = `/api/portal/${id}`
  return { ...visitor, clientId, base, slots: async () => (await visitor.call('get', `${base}/slots`).expect(200)).body.slots as string[] }
}

describe('boş saatler', () => {
  const now = new Date('2031-03-10T06:30:00.000Z') // İstanbul'da pazartesi 09:30.
  const settings: BookingSettings = { ...DEFAULT_BOOKING, enabled: true, slotMinutes: 45, noticeHours: 2, hours: [{ day: 1, start: '09:00', end: '13:00' }] }
  const on = (slots: { startsAt: string }[], date: string) => slots.filter((s) => istanbulDateOf(s.startsAt) === date).map((s) => istanbulTimeOf(s.startsAt))

  it('çalışma saatinden taşmaz, en az süreyi ve dolu saatleri dikkate alır', () => {
    const slots = freeSlots(settings, [{ startsAt: '2031-03-17T07:00:00.000Z', endsAt: '2031-03-17T07:30:00.000Z' }], now)
    expect(on(slots, '2031-03-10')).toEqual(['12:00'])
    expect(on(slots, '2031-03-17')).toEqual(['09:00', '10:30', '11:15', '12:00'])
    expect(on(slots, '2031-03-11')).toEqual([])
    expect(freeSlots({ ...settings, enabled: false }, [], now)).toEqual([])
  })
})

describe('randevu isteği', () => {
  it('istek saati kapatır, onaylanınca randevu olur ve iki tarafa bildirim gider', async () => {
    const naz = await dietitian()
    const deniz = await clientOf(naz)
    await naz.call('post', '/api/push', subscription()).expect(204)
    await deniz.call('post', '/api/push', subscription()).expect(204)
    const [startsAt] = await deniz.slots()
    await deniz.call('post', `${deniz.base}/requests`, { startsAt }).expect(204)
    expect(sent.map((s) => s.message.title)).toEqual(['Yeni randevu isteği'])
    expect(JSON.stringify(sent)).not.toContain('Deniz')
    expect(await deniz.slots()).not.toContain(startsAt)
    expect((await deniz.call('get', deniz.base).expect(200)).body).toMatchObject({ canBook: true, requests: [{ startsAt, declined: false }], appointments: [] })

    const [pending] = (await naz.call('get', '/api/booking/requests').expect(200)).body
    expect(pending).toMatchObject({ clientId: deniz.clientId, startsAt })
    await naz.call('post', `/api/booking/requests/${pending.id}`, { accept: true }).expect(204)
    await naz.call('post', `/api/booking/requests/${pending.id}`, { accept: true }).expect(404)
    expect(sent.at(-1)!.message.title).toBe('Randevunuz onaylandı')
    expect((await deniz.call('get', deniz.base).expect(200)).body).toMatchObject({ requests: [], appointments: [{ startsAt, status: 'scheduled', meetingUrl: null }] })
    // Diyetisyenin cihazları randevuyu eşitlemeyle alır.
    expect((await db.$client.query("select 1 from record_changes where collection = 'appointments'")).rowCount).toBe(1)
  })

  it('reddedilen istek danışana görünür ve saat yeniden açılır; danışan isteğini geri çekebilir', async () => {
    const naz = await dietitian()
    const deniz = await clientOf(naz)
    const [first, second] = await deniz.slots()
    await deniz.call('post', `${deniz.base}/requests`, { startsAt: first }).expect(204)
    const [pending] = (await naz.call('get', '/api/booking/requests')).body
    await naz.call('post', `/api/booking/requests/${pending.id}`, { accept: false }).expect(204)
    expect((await deniz.call('get', deniz.base)).body.requests).toMatchObject([{ startsAt: first, declined: true }])
    expect(await deniz.slots()).toContain(first)
    await deniz.call('post', `${deniz.base}/requests`, { startsAt: second }).expect(204)
    const request = (await deniz.call('get', deniz.base)).body.requests.find((r: { declined: boolean }) => !r.declined)
    await deniz.call('delete', `${deniz.base}/requests/${request.id}`).expect(204)
    expect((await naz.call('get', '/api/booking/requests')).body).toEqual([])
  })

  it('aynı saati aynı anda isteyen iki danışandan biri alır', async () => {
    const naz = await dietitian()
    const people = [await clientOf(naz), await clientOf(naz)]
    const [startsAt] = await people[0]!.slots()
    const statuses = await Promise.all(people.map(async (p) => (await p.call('post', `${p.base}/requests`, { startsAt })).status))
    expect(statuses.sort()).toEqual([204, 409])
  })

  it('çalışma saati dışı, geçmiş ve dördüncü istek kabul edilmez; kapalıyken saat verilmez', async () => {
    const naz = await dietitian()
    const deniz = await clientOf(naz)
    const slots = await deniz.slots()
    await deniz.call('post', `${deniz.base}/requests`, { startsAt: new Date(Date.parse(slots[0]!) + 60_000).toISOString() }).expect(409)
    await deniz.call('post', `${deniz.base}/requests`, { startsAt: '2020-01-06T07:00:00.000Z' }).expect(409)
    await deniz.call('post', `${deniz.base}/requests`, { startsAt: 'yarın' }).expect(400)
    for (const startsAt of slots.slice(0, 3)) await deniz.call('post', `${deniz.base}/requests`, { startsAt }).expect(204)
    await deniz.call('post', `${deniz.base}/requests`, { startsAt: slots[3]! }).expect(409)
    await naz.call('post', '/api/booking', { ...everyDay, enabled: false }).expect(200)
    expect(await deniz.slots()).toEqual([])
  })

  it('onaylanırken saat dolmuşsa çakışan randevu oluşmaz', async () => {
    const naz = await dietitian()
    const deniz = await clientOf(naz)
    const [startsAt] = await deniz.slots()
    await deniz.call('post', `${deniz.base}/requests`, { startsAt }).expect(204)
    await db.$client.query("insert into appointments (owner_id, client_id, starts_at, ends_at) values ($1, $2, $3, $3::timestamptz + interval '30 minutes')", [naz.ownerId, deniz.clientId, startsAt])
    const [pending] = (await naz.call('get', '/api/booking/requests')).body
    await naz.call('post', `/api/booking/requests/${pending.id}`, { accept: true }).expect(409)
  })

  it('başka diyetisyen ve başka danışan isteğe dokunamaz', async () => {
    const naz = await dietitian()
    const [deniz, other] = [await clientOf(naz), await clientOf(naz)]
    const stranger = await dietitian()
    const [startsAt] = await deniz.slots()
    await deniz.call('post', `${deniz.base}/requests`, { startsAt }).expect(204)
    const [pending] = (await naz.call('get', '/api/booking/requests')).body
    expect((await stranger.call('get', '/api/booking/requests')).body).toEqual([])
    await stranger.call('post', `/api/booking/requests/${pending.id}`, { accept: true }).expect(404)
    await other.call('delete', `${other.base}/requests/${pending.id}`).expect(204)
    expect((await naz.call('get', '/api/booking/requests')).body).toHaveLength(1)
    expect((await other.call('get', other.base)).body.requests).toEqual([])
    await other.call('get', `${deniz.base}/slots`).expect(404)
    await deniz.call('get', '/api/booking').expect(403)
    // Erişim kapanınca bekleyen istek de düşer.
    await naz.call('delete', `/api/clients/${deniz.clientId}/access`).expect(204)
    expect((await naz.call('get', '/api/booking/requests')).body).toEqual([])
  })

  it('geçersiz ayar kaydedilmez', async () => {
    const naz = await dietitian()
    const hours = everyDay.hours
    for (const bad of [{ hours: [] }, { slotMinutes: 7 }, { hours: [{ day: 8, start: '09:00', end: '10:00' }] }, { hours: [{ day: 1, start: '10:00', end: '09:00' }] }, { hours: [...hours, { day: 1, start: '11:00', end: '13:00' }] }]) {
      await naz.call('post', '/api/booking', { ...everyDay, ...bad }).expect(400)
    }
  })
})

/** `minutes` sonra başlayan randevu. */
async function appointment(ownerId: string, clientId: string, minutes: number): Promise<string> {
  const { rows } = await db.$client.query("insert into appointments (owner_id, client_id, starts_at, ends_at) values ($1, $2, now() + make_interval(mins => $3), now() + make_interval(mins => $3 + 30)) returning id", [ownerId, clientId, minutes])
  return rows[0].id
}

describe('görüşme bağlantısı', () => {
  it('danışana randevusuyla gelir; yalnızca sahibi yazar ve yalnızca https kabul edilir', async () => {
    const naz = await dietitian()
    const deniz = await clientOf(naz)
    const id = await appointment(naz.ownerId, deniz.clientId, 30)
    const url = 'https://meet.google.com/abc-defg-hij'
    await naz.call('post', `/api/meetings/${id}`, { url }).expect(204)
    expect((await naz.call('get', '/api/meetings')).body).toEqual({ urls: { [id]: url }, lastUrl: url })
    expect((await deniz.call('get', deniz.base)).body.appointments[0].meetingUrl).toBe(url)
    const stranger = await dietitian()
    await stranger.call('post', `/api/meetings/${id}`, { url: 'https://example.com/x' }).expect(404)
    await stranger.call('post', `/api/meetings/${id}`, { url: null }).expect(204)
    expect((await stranger.call('get', '/api/meetings')).body).toEqual({ urls: {}, lastUrl: null })
    for (const bad of ['javascript:alert(1)', 'http://meet.google.com/a', 'meet', 'https://a:b@x.com']) await naz.call('post', `/api/meetings/${id}`, { url: bad }).expect(400)
    expect((await deniz.call('get', deniz.base)).body.appointments[0].meetingUrl).toBe(url)
    await naz.call('post', `/api/meetings/${id}`, { url: null }).expect(204)
    expect((await deniz.call('get', deniz.base)).body.appointments[0].meetingUrl).toBeNull()
  })
})

describe('hatırlatma', () => {
  it('yaklaşan randevuyu iki tarafa bir kez bildirir', async () => {
    const naz = await dietitian()
    const deniz = await clientOf(naz)
    await naz.call('post', '/api/push', subscription()).expect(204)
    await deniz.call('post', '/api/push', subscription()).expect(204)
    const id = await appointment(naz.ownerId, deniz.clientId, 60)
    await appointment(naz.ownerId, deniz.clientId, 300)
    const cancelled = await appointment(naz.ownerId, deniz.clientId, 20)
    await db.$client.query("update appointments set status = 'cancelled' where id = $1", [cancelled])
    const counts = await Promise.all([sendReminders(db, push), sendReminders(db, push)])
    expect(counts.reduce((a, b) => a + b)).toBe(1)
    expect(sent.map((s) => s.message.url).sort()).toEqual(['/appointments', '/danisan'])
    await db.$client.query("update appointments set starts_at = starts_at + interval '5 minutes' where id = $1", [id])
    expect(await sendReminders(db, push)).toBe(1)
  })

  it('erişimi kapanan danışana gitmez; izni kaldırılmış cihaz silinir', async () => {
    const naz = await dietitian()
    const deniz = await clientOf(naz)
    await naz.call('post', '/api/push', subscription()).expect(204)
    await deniz.call('post', '/api/push', subscription()).expect(204)
    await naz.call('delete', `/api/clients/${deniz.clientId}/access`).expect(204)
    await appointment(naz.ownerId, deniz.clientId, 60)
    status = 410
    await sendReminders(db, push)
    expect(sent.map((s) => s.message.url)).toEqual(['/appointments'])
    expect((await db.$client.query('select auth_id from push_subscriptions')).rows).toEqual([{ auth_id: deniz.user.authId }])
  })
})

describe('bildirim aboneliği', () => {
  it('yalnızca tarayıcıların bildirim sunucuları kabul edilir', () => {
    const keys = subscription().keys
    const ok = (endpoint: string) => subscriptionSchema.safeParse({ endpoint, keys }).success
    expect(['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x'].map(ok)).toEqual([true, true, true, true])
    expect(['http://fcm.googleapis.com/x', 'https://169.254.169.254/x', 'https://fcm.googleapis.com.evil.com/x', 'https://evilpush.apple.com/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x'].map(ok)).toEqual([false, false, false, false, false, false])
  })

  it('başkasının cihazı silinemez; anahtar sabittir ve gizli kısmı yanıtta yoktur', async () => {
    const [a, b] = [await person('A'), await person('B')]
    const device = subscription()
    await a.call('post', '/api/push', device).expect(204)
    await b.call('post', '/api/push/remove', { endpoint: device.endpoint }).expect(204)
    const count = async () => (await db.$client.query('select 1 from push_subscriptions')).rowCount
    expect(await count()).toBe(1)
    await a.call('post', '/api/push/remove', { endpoint: device.endpoint }).expect(204)
    expect(await count()).toBe(0)
    expect(createPush(TEST_SECRET, 'https://example.com').publicKey).toBe(vapidKeys(TEST_SECRET).publicKey)
    expect(Buffer.from(vapidKeys(TEST_SECRET).publicKey, 'base64url')).toHaveLength(65)
  })
})
