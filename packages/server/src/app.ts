import { idSchema } from '@diyetgo/shared'
import { sql } from 'drizzle-orm'
import express, { type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod'
import type { Db } from './db/client'
import { ApiError, errorHandler, parse } from './errors'
import { IDENTITY_HEADER, LOCAL_USER, readIdentity } from './identity'
import { addStarterFoods, deleteOwnerData, ownerIdFor } from './services/account'
import { draftPlan, draftsUsed, MONTHLY_LIMIT, type AskAi } from './services/ai-draft'
import { publicBillingRoutes } from './routes/billing'
import { billingState, cancelBilling, closeBilling, refreshBilling, startCheckout } from './services/billing'
import type { Iyzico } from './services/iyzico'
import { bookingSettings, decideRequest, pendingRequests, saveBookingSettings } from './services/booking'
import { accessOf, inviteClient, planShare, revokeClient, setPlanShare } from './services/client-access'
import { eraseClient } from './services/erase'
import { acceptTerms, acceptedTerms, recordEvent } from './services/events'
import { importBackup } from './services/import'
import { assertWritable, planFor } from './services/plan'
import { meetingsOf, setMeeting } from './services/meetings'
import { createPush, type Push, removeSubscription, saveSubscription, SITE_URL, subscriptionSchema } from './services/push'
import { snapshot, sync } from './services/sync'
import { portalRoutes } from './routes/portal'

/** İsteğin hangi hesap için gönderildiği (`/api/me` yanıtındaki `id`). */
export const ACCOUNT_HEADER = 'x-account-id'

const termsSchema = z.object({ version: z.string().min(1).max(20).regex(/^[\w.-]+$/) })

const shareSchema = z.object({ shared: z.boolean() })

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * `signingSecret` varsa istekler yalnızca gate'ten kabul edilir; köken (CSRF) denetimi ve hız sınırı
 * gate'tedir. Yoksa yerel geliştirmedir: istekler yalnızca bu makineden gelebilir ve hepsi aynı deneme
 * hesabına aittir. Canlıda anahtarın dolu olduğunu `vercel.ts` denetler. `plansOpen` verilmezse
 * abonelik kapalıdır: deneme süresi tutulmaz ve sınır yoktur.
 */
export function createApp(db: Db, { signingSecret, plansOpen = false, push = signingSecret ? createPush(signingSecret, SITE_URL) : null, askAi = null, billing = null }: { signingSecret: string | undefined; plansOpen?: boolean; push?: Push | null; askAi?: AskAi | null; billing?: { iyzico: Iyzico; /** API'nin kendi adresi; kart formu burada açılır. */ apiUrl: string; siteUrl: string; /** Deneme ortamını yalnızca bu e-postalar kullanabilir; `null`: herkes (yerel). */ testers: string[] | null } | null }) {
  /** Hesap değiştirilebiliyorsa aktif danışan sınırı; abonelik kapalıysa sınır yoktur. */
  const writableLimit = (authId: string) => (plansOpen ? assertWritable(db, authId) : Promise.resolve(null))
  const app = express()
  app.disable('x-powered-by')
  // Sağlık verisi içeren yanıtlar tarayıcıda veya aradaki önbelleklerde saklanmasın; içerik türü tahmin edilmesin.
  app.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY' })
    next()
  })
  if (!signingSecret) app.use(localOnly)
  /** API'nin ve veritabanı bağlantısının çalıştığını doğrular; oturum gerektirmez. */
  app.get('/api/health', async (_req, res) => {
    await db.execute(sql`select 1`)
    res.json({ status: 'ok', database: 'ok' })
  })

  if (billing) app.use('/api/billing', publicBillingRoutes(db, billing.siteUrl))

  // Buradan sonraki tüm uçlar giriş ister; servisler yalnızca giriş yapan diyetisyenin kayıtlarını görür.
  app.use('/api', async (req, res, next) => {
    const user = signingSecret ? await readIdentity(req.get(IDENTITY_HEADER), signingSecret) : LOCAL_USER
    if (user === 'invalid') throw new ApiError('forbidden', 'Bu adres yalnızca site üzerinden kullanılabilir.')
    if (!user) throw new ApiError('unauthorized', 'Oturumunuz kapalı. Lütfen giriş yapın.')
    res.locals.user = user
    next()
  })
  // Danışanın uçları diyetisyen hesabından önce gelir: danışana diyetisyen hesabı açılmaz.
  app.use('/api/portal', portalRoutes(db, writableLimit, push))
  // Bildirim ayarı diyetisyen ve danışan için ortaktır; yalnızca kişinin kendi cihazlarını etkiler.
  app.get('/api/push', (_req, res) => {
    res.json({ publicKey: push?.publicKey ?? null })
  })
  app.post('/api/push', express.json({ limit: '4kb' }), async (req, res) => {
    await saveSubscription(db, res.locals.user.authId, parse(subscriptionSchema, req.body ?? {}))
    res.status(204).end()
  })
  app.post('/api/push/remove', express.json({ limit: '4kb' }), async (req, res) => {
    await removeSubscription(db, res.locals.user.authId, parse(z.object({ endpoint: z.string().max(1000) }), req.body ?? {}).endpoint)
    res.status(204).end()
  })
  app.use('/api', async (_req, res, next) => {
    const { user } = res.locals
    res.locals.ownerId = await ownerIdFor(db, user)
    next()
  })
  app.get('/api/me', async (_req, res) => {
    const { authId, name, email } = res.locals.user
    const plan = plansOpen ? await planFor(db, authId) : null
    // `id`, cihazdaki kopyanın kime ait olduğunu belirler. Yerelde gate olmadığı için çıkış da yoktur.
    const termsVersion = await acceptedTerms(db, authId)
    res.json({ id: res.locals.ownerId, name, email, canSignOut: signingSecret !== undefined, plan, termsVersion })
  })
  // Cihaz, ekrandaki kayıtların kime ait olduğunu söyler. O tarayıcıda başka biri giriş yapmışsa hiçbir
  // şey okunmaz, yazılmaz veya silinmez.
  app.use('/api', (req, res, next) => {
    if (req.get(ACCOUNT_HEADER) !== res.locals.ownerId) throw new ApiError('conflict', 'Bu tarayıcıda başka bir hesapla giriş yapılmış. Sayfayı yenileyin.')
    next()
  })
  app.delete('/api/account', async (_req, res) => {
    // Verisini silen kişiden ödeme alınmaya devam edilmesin; iptal edilemezse silme de yapılmaz.
    if (billing) await closeBilling(db, billing.iyzico, res.locals.user.authId)
    await deleteOwnerData(db, res.locals.ownerId)
    res.status(204).end()
  })
  app.post('/api/terms', express.json({ limit: '1kb' }), async (req, res) => {
    const { version } = parse(termsSchema, req.body ?? {})
    await acceptTerms(db, res.locals.ownerId, res.locals.user.authId, version)
    res.status(204).end()
  })
  // Abonelik bitse de kişisel veri silinebilmelidir; `assertWritable` bilerek yoktur.
  app.delete('/api/clients/:id', async (req, res) => {
    await eraseClient(db, res.locals.ownerId, parse(idSchema.toLowerCase(), req.params.id))
    res.status(204).end()
  })

  // ---------- Danışan ekranı ----------
  const idOf = (req: Request) => parse(idSchema.toLowerCase(), req.params.id)
  app.get('/api/clients/:id/access', async (req, res) => {
    res.json(await accessOf(db, res.locals.ownerId, idOf(req)))
  })
  app.post('/api/clients/:id/access', async (req, res) => {
    await writableLimit(res.locals.user.authId)
    res.json(await inviteClient(db, res.locals.ownerId, idOf(req)))
  })
  app.delete('/api/clients/:id/access', async (req, res) => {
    await revokeClient(db, res.locals.ownerId, idOf(req))
    res.status(204).end()
  })
  app.get('/api/plans/:id/share', async (req, res) => {
    res.json(await planShare(db, res.locals.ownerId, idOf(req)))
  })
  app.post('/api/plans/:id/share', express.json({ limit: '1kb' }), async (req, res) => {
    const { shared } = parse(shareSchema, req.body ?? {})
    if (shared) await writableLimit(res.locals.user.authId)
    await setPlanShare(db, res.locals.ownerId, idOf(req), shared)
    res.json(await planShare(db, res.locals.ownerId, idOf(req)))
  })
  // ---------- Abonelik ödemesi ----------
  // Deneme ortamında herkesin bildiği kart numaraları geçerlidir; bedava paket alınamasın.
  const iyzicoFor = ({ email }: { email: string }) =>
    billing && plansOpen && (!billing.iyzico.sandbox || !billing.testers || billing.testers.includes(email.toLowerCase())) ? billing.iyzico : null
  const iyzicoOrFail = (user: { email: string }) => {
    const iyzico = iyzicoFor(user)
    if (!iyzico) throw new ApiError('restricted', 'İnternetten ödeme henüz açılmadı.')
    return iyzico
  }
  const stateFor = (user: { authId: string; email: string }) => billingState(db, iyzicoFor(user), user.authId)
  app.get('/api/billing', async (_req, res) => {
    res.json(await stateFor(res.locals.user))
  })
  app.post('/api/billing/checkout', express.json({ limit: '4kb' }), async (req, res) => {
    const id = await startCheckout(db, iyzicoOrFail(res.locals.user), res.locals.user, `${billing!.apiUrl}/api/billing/return`, req.body ?? {})
    res.json({ url: `${billing!.apiUrl}/api/billing/form/${id}` })
  })
  app.post('/api/billing/refresh', async (_req, res) => {
    await refreshBilling(db, iyzicoOrFail(res.locals.user), res.locals.user.authId)
    res.json(await stateFor(res.locals.user))
  })
  app.post('/api/billing/cancel', async (_req, res) => {
    await cancelBilling(db, iyzicoOrFail(res.locals.user), res.locals.user.authId)
    res.json(await stateFor(res.locals.user))
  })

  // ---------- Yapay zekâ ile taslak ----------
  const draftLimit = async (authId: string) => (plansOpen && (await planFor(db, authId)).status !== 'active' ? MONTHLY_LIMIT.trial : MONTHLY_LIMIT.paid)
  app.get('/api/ai', async (_req, res) => {
    const { authId } = res.locals.user
    res.json({ enabled: askAi !== null, remaining: askAi ? Math.max(0, (await draftLimit(authId)) - (await draftsUsed(db, authId))) : 0 })
  })
  app.post('/api/ai/draft', express.json({ limit: '128kb' }), async (req, res) => {
    const { authId } = res.locals.user
    if (!askAi) throw new ApiError('restricted', 'Yapay zekâ ile taslak henüz açılmadı.')
    await writableLimit(authId)
    res.json({ meals: await draftPlan(db, askAi, { ownerId: res.locals.ownerId, authId, limit: await draftLimit(authId) }, req.body ?? {}) })
  })

  // ---------- İnternetten randevu ve görüntülü görüşme ----------
  const small = express.json({ limit: '8kb' })
  app.get('/api/booking', async (_req, res) => {
    res.json(await bookingSettings(db, res.locals.ownerId))
  })
  app.post('/api/booking', small, async (req, res) => {
    await writableLimit(res.locals.user.authId)
    res.json(await saveBookingSettings(db, res.locals.ownerId, req.body ?? {}))
  })
  app.get('/api/booking/requests', async (_req, res) => {
    res.json(await pendingRequests(db, res.locals.ownerId))
  })
  app.post('/api/booking/requests/:id', small, async (req, res) => {
    const { accept } = parse(z.object({ accept: z.boolean() }), req.body ?? {})
    if (accept) await writableLimit(res.locals.user.authId)
    await decideRequest(db, push, res.locals.ownerId, idOf(req), accept)
    res.status(204).end()
  })
  app.get('/api/meetings', async (_req, res) => {
    res.json(await meetingsOf(db, res.locals.ownerId))
  })
  app.post('/api/meetings/:id', small, async (req, res) => {
    await writableLimit(res.locals.user.authId)
    await setMeeting(db, res.locals.ownerId, idOf(req), req.body ?? {})
    res.status(204).end()
  })

  app.post('/api/foods/starter', async (_req, res) => {
    await writableLimit(res.locals.user.authId)
    res.json(await addStarterFoods(db, res.locals.ownerId))
  })
  // Yedek dosyası olduğu gibi gönderilir. Vercel 4,5 MB'tan büyük isteği zaten kabul etmez.
  app.post('/api/import', express.text({ type: 'application/json', limit: '4mb' }), async (req, res) => {
    const clientLimit = await writableLimit(res.locals.user.authId)
    res.json(await importBackup(db, res.locals.ownerId, typeof req.body === 'string' ? req.body : '', clientLimit))
  })
  app.post('/api/sync', express.json({ limit: '4mb' }), async (req, res) => {
    // Yalnızca yenileri alan istek süre bitse de çalışır.
    const clientLimit = req.body?.changes?.length > 0 ? await writableLimit(res.locals.user.authId) : null
    res.json(await sync(db, res.locals.ownerId, req.body, clientLimit))
  })
  app.get('/api/sync/snapshot', async (req, res) => {
    const page = await snapshot(db, res.locals.ownerId, req.query.after)
    // Kayıtların cihaza kopyalanması ilk sayfayla bir kez yazılır.
    if (req.query.after === undefined) await recordEvent(db, res.locals.user.authId, 'data_copied')
    res.json(page)
  })

  app.use('/api', () => {
    throw new ApiError('not_found', 'İstenen API adresi bulunamadı.')
  })
  app.use(errorHandler)
  return app
}

/** Başka bir sitenin, DNS rebinding ya da gizli bir formla yerel API'yi kullanmasını engeller. */
function localOnly(req: Request, _res: Response, next: NextFunction) {
  const origin = req.get('origin')
  if (!LOCAL_HOSTNAMES.has(req.hostname) || (origin !== undefined && !LOCAL_HOSTNAMES.has(URL.parse(origin)?.hostname ?? ''))) {
    throw new ApiError('forbidden', 'Bu API yalnızca yerel adresten kullanılabilir.')
  }
  next()
}
