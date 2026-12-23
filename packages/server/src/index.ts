/** Yerel geliştirme sunucusu. Canlıda `vercel.ts` kullanılır. */
import { createApp } from './app'
import { createDb } from './db/client'
import { describeDatabaseUrl, requireEnv } from './env'
import { parsePlanPrice } from './services/plan'

const databaseUrl = requireEnv('DATABASE_URL')
const port = Number(process.env.PORT ?? 3001)
const host = '127.0.0.1'
const monthlyPriceTry = parsePlanPrice(process.env.PLAN_PRICE_TRY)
if (monthlyPriceTry === null) throw new Error('PLAN_PRICE_TRY pozitif bir sayı olmalı veya boş bırakılmalı.')

createApp(createDb(databaseUrl), { signingSecret: process.env.SIGNING_SECRET || undefined, monthlyPriceTry }).listen(port, host, () => {
  console.log(`Diyetgo API: http://${host}:${port}/api (veritabanı: ${describeDatabaseUrl(databaseUrl)})`)
})
