/** Canlıdaki API (Vercel Function). `scripts/build-vercel.mjs` bunu tek dosyaya paketler. */
import { attachDatabasePool } from '@vercel/functions'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createApp } from './app'
import { iyzicoFromEnv } from './services/iyzico'
import { API_URL, SITE_URL } from './services/push'
import { createAskAi } from './services/ai-draft'
import { createDb } from './db/client'

const databaseUrl = process.env.DATABASE_URL
const signingSecret = process.env.SIGNING_SECRET?.trim()

/** Anahtarsız `createApp` herkesi deneme hesabına alır; eksik ayarla API hiçbir isteğe cevap vermez. */
function liveApp() {
  const missing = [!databaseUrl && 'DATABASE_URL', !(signingSecret && signingSecret.length >= 32) && 'SIGNING_SECRET'].filter(Boolean)
  if (!databaseUrl || missing.length > 0) {
    return (_req: IncomingMessage, res: ServerResponse) => {
      console.error(`Eksik veya geçersiz ayar: ${missing.join(', ')}`)
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ error: { code: 'internal', message: 'Site şu an hazır değil.', fieldErrors: {}, conflictingIds: [] } }))
    }
  }
  const db = createDb(databaseUrl)
  // Neon uykuya geçerken boştaki bağlantıyı kapatır; yakalanmazsa sunucu çöker.
  db.$client.on('error', (error) => console.error('Boştaki veritabanı bağlantısı kapandı:', error.message))
  attachDatabasePool(db.$client)
  // Anahtar yoksa yapay zekâ düğmesi hiç görünmez.
  const iyzico = iyzicoFromEnv(process.env)
  const aiKey = process.env.ANTHROPIC_API_KEY?.trim()
  return createApp(db, { signingSecret, plansOpen: process.env.PLANS_OPEN?.trim() === '1', askAi: aiKey ? createAskAi(aiKey) : null, billing: iyzico && { iyzico, apiUrl: API_URL, siteUrl: SITE_URL, testers: (process.env.IYZICO_TESTERS ?? '').toLowerCase().split(',').map((e) => e.trim()) } })
}

export default liveApp()
