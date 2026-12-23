/** iyzico'nun açtığı, oturum istemeyen iki adres. Kişisel veri ve ödeme durumu döndürmezler. */
import { Router } from 'express'
import type { Db } from '../db/client'
import { checkoutHtml } from '../services/billing'

const page = (content: string) => `<!doctype html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Diyetgo · Ödeme</title></head>
<body style="margin:0;padding:16px;font-family:system-ui,sans-serif">${content}</body></html>`

/**
 * Kart formu, danışan kayıtlarının tutulduğu site adresinden ayrı bir adreste açılır; ödeme kuruluşunun
 * kodu o kayıtlara erişemez.
 */
export function publicBillingRoutes(db: Db, siteUrl: string): Router {
  const router = Router()
  router.get('/form/:id', async (req, res) => {
    const html = await checkoutHtml(db, req.params.id)
    res.set('Referrer-Policy', 'strict-origin-when-cross-origin').type('html')
    if (html) res.send(page(`<div id="iyzipay-checkout-form" class="responsive"></div>${html}`))
    else res.status(404).send(page(`<p>Ödeme sayfasının süresi doldu.</p><p><a href="${siteUrl}/settings">Ayarlara dön</a></p>`))
  })
  // iyzico buraya form gönderir. Gelen bilgiye güvenilmez; sonuç, kişi siteye dönünce iyzico'ya sorulur.
  router.all('/return', (_req, res) => res.redirect(303, `${siteUrl}/settings?odeme=1`))
  return router
}
