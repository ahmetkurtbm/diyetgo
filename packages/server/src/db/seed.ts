/**
 * `npm run db:seed`: demo diyetisyen hesabını ve `@diyetgo/shared/seed` içindeki kurgusal verileri
 * `DATABASE_URL` veritabanına yükler.
 *
 * - Hesap, gate olmadan çalışan yerel API'nin kullandığı deneme hesabıdır (`LOCAL_USER`).
 * - Veriler bu hesaba aittir. Kimlikler sabit olduğu için tekrar çalıştırıldığında mevcut kayıtlar
 *   atlanır, çoğalmaz. Tarihler seed'in ilk çalıştırıldığı güne göre hesaplanır.
 */
import { istanbulDateOf } from '@diyetgo/shared'
import { createSeedData } from '@diyetgo/shared/seed'
import { describeDatabaseUrl, requireEnv } from '../env'
import { ownerIdFor } from '../services/account'
import { addRecords } from '../services/import'
import { LOCAL_USER } from '../identity'
import { createDb } from './client'

const url = requireEnv('DATABASE_URL')
console.log(`Seed hedefi: ${describeDatabaseUrl(url)}`)

const seed = createSeedData(istanbulDateOf(new Date()))
const db = createDb(url)
try {
  const ownerId = await ownerIdFor(db, LOCAL_USER)
  // Kimlikler olduğu gibi kalır: bu hesap yereldeki tek hesaptır.
  const result = await db.transaction((tx) => addRecords(tx, ownerId, seed, (_owner, _name, id) => id))
  console.log('Seed tamamlandı:', result)
} finally {
  await db.$client.end()
}
