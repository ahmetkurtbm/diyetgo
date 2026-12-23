/** Yerel geliştirme sunucusu. Canlıda `vercel.ts` kullanılır. */
import { createApp } from './app'
import { iyzicoFromEnv } from './services/iyzico'
import { createAskAi } from './services/ai-draft'
import { createDb } from './db/client'
import { describeDatabaseUrl, requireEnv } from './env'

const databaseUrl = requireEnv('DATABASE_URL')
const port = Number(process.env.PORT ?? 3001)
const host = '127.0.0.1'

const iyzico = iyzicoFromEnv(process.env)
const aiKey = process.env.ANTHROPIC_API_KEY?.trim()
createApp(createDb(databaseUrl), { signingSecret: process.env.SIGNING_SECRET || undefined, plansOpen: process.env.PLANS_OPEN === '1', askAi: aiKey ? createAskAi(aiKey) : null, billing: iyzico && { iyzico, apiUrl: `http://localhost:${port}`, siteUrl: process.env.SITE_URL || 'http://localhost:5173', testers: null } }).listen(port, host, () => {
  console.log(`Diyetgo API: http://${host}:${port}/api (veritabanı: ${describeDatabaseUrl(databaseUrl)})`)
})
