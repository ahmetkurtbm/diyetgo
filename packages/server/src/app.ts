import { sql } from 'drizzle-orm'
import express, { type NextFunction, type Request, type Response } from 'express'
import type { Db } from './db/client'
import { ApiError, errorHandler } from './errors'
import { IDENTITY_HEADER, LOCAL_USER, readIdentity } from './identity'
import { deleteOwnerData, ownerIdFor } from './services/account'
import { importBackup } from './services/import'
import { assertWritable, planFor } from './services/plan'
import { snapshot, sync } from './services/sync'

/** İsteğin hangi hesap için gönderildiği (`/api/me` yanıtındaki `id`). */
export const ACCOUNT_HEADER = 'x-account-id'

const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * `signingSecret` varsa istekler yalnızca gate'ten kabul edilir; köken (CSRF) denetimi ve hız sınırı
 * gate'tedir. Yoksa yerel geliştirmedir: istekler yalnızca bu makineden gelebilir ve hepsi aynı deneme
 * hesabına aittir. Canlıda anahtarın dolu olduğunu `vercel.ts` denetler. `monthlyPriceTry` verilmezse
 * abonelik kapalıdır: deneme süresi tutulmaz ve sınır yoktur.
 */
export function createApp(db: Db, { signingSecret, monthlyPriceTry }: { signingSecret: string | undefined; monthlyPriceTry?: number }) {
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

  // Buradan sonraki tüm uçlar giriş ister; servisler yalnızca giriş yapan diyetisyenin kayıtlarını görür.
  app.use('/api', async (req, res, next) => {
    const user = signingSecret ? await readIdentity(req.get(IDENTITY_HEADER), signingSecret) : LOCAL_USER
    if (user === 'invalid') throw new ApiError('forbidden', 'Bu adres yalnızca site üzerinden kullanılabilir.')
    if (!user) throw new ApiError('unauthorized', 'Oturumunuz kapalı. Lütfen giriş yapın.')
    res.locals.user = user
    res.locals.ownerId = await ownerIdFor(db, user)
    next()
  })
  app.get('/api/me', async (_req, res) => {
    const { authId, name, email } = res.locals.user
    const plan = monthlyPriceTry === undefined ? null : await planFor(db, authId, monthlyPriceTry)
    // `id`, cihazdaki kopyanın kime ait olduğunu belirler. Yerelde gate olmadığı için çıkış da yoktur.
    res.json({ id: res.locals.ownerId, name, email, canSignOut: signingSecret !== undefined, plan })
  })
  // Cihaz, ekrandaki kayıtların kime ait olduğunu söyler. O tarayıcıda başka biri giriş yapmışsa hiçbir
  // şey okunmaz, yazılmaz veya silinmez.
  app.use('/api', (req, res, next) => {
    if (req.get(ACCOUNT_HEADER) !== res.locals.ownerId) throw new ApiError('conflict', 'Bu tarayıcıda başka bir hesapla giriş yapılmış. Sayfayı yenileyin.')
    next()
  })
  app.delete('/api/account', async (_req, res) => {
    await deleteOwnerData(db, res.locals.ownerId)
    res.status(204).end()
  })
  // Yedek dosyası olduğu gibi gönderilir. Vercel 4,5 MB'tan büyük isteği zaten kabul etmez.
  app.post('/api/import', express.text({ type: 'application/json', limit: '4mb' }), async (req, res) => {
    await assertWritable(db, res.locals.user.authId, monthlyPriceTry)
    res.json(await importBackup(db, res.locals.ownerId, typeof req.body === 'string' ? req.body : ''))
  })
  app.post('/api/sync', express.json({ limit: '4mb' }), async (req, res) => {
    // Yalnızca yenileri alan istek süre bitse de çalışır.
    if (req.body?.changes?.length > 0) await assertWritable(db, res.locals.user.authId, monthlyPriceTry)
    res.json(await sync(db, res.locals.ownerId, req.body))
  })
  app.get('/api/sync/snapshot', async (req, res) => {
    res.json(await snapshot(db, res.locals.ownerId, req.query.after))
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
