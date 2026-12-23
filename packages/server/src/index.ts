/** Yerel geliştirme sunucusu. Canlıda `vercel.ts` kullanılır. */
import { createApp } from './app'
import { createDb } from './db/client'
import { describeDatabaseUrl, requireEnv } from './env'

const databaseUrl = requireEnv('DATABASE_URL')
const port = Number(process.env.PORT ?? 3001)
const host = '127.0.0.1'

createApp(createDb(databaseUrl), { signingSecret: process.env.SIGNING_SECRET || undefined, plansOpen: process.env.PLANS_OPEN === '1' }).listen(port, host, () => {
  console.log(`Diyetgo API: http://${host}:${port}/api (veritabanı: ${describeDatabaseUrl(databaseUrl)})`)
})
