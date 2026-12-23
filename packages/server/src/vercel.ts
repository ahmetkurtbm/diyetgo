/** Canlıdaki API (Vercel Function). `scripts/build-vercel.mjs` bunu tek dosyaya paketler. */
import { attachDatabasePool } from '@vercel/functions'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createApp } from './app'
import { createDb } from './db/client'
import { parsePlanPrice } from './services/plan'

const databaseUrl = process.env.DATABASE_URL
const signingSecret = process.env.SIGNING_SECRET?.trim()
const monthlyPriceTry = parsePlanPrice(process.env.PLAN_PRICE_TRY)

/** Anahtarsız `createApp` herkesi deneme hesabına alır; eksik ayarla API hiçbir isteğe cevap vermez. */
function liveApp() {
  const missing = [!databaseUrl && 'DATABASE_URL', !(signingSecret && signingSecret.length >= 32) && 'SIGNING_SECRET', monthlyPriceTry === null && 'PLAN_PRICE_TRY'].filter(Boolean)
  if (!databaseUrl || monthlyPriceTry === null || missing.length > 0) {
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
  return createApp(db, { signingSecret, monthlyPriceTry })
}

export default liveApp()
