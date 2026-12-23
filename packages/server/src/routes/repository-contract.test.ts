/**
 * Web'deki repository sözleşmesini hesaplı sürüme karşı çalıştırır: cihazdaki depo → gerçek HTTP →
 * Express → PostgreSQL. Her senaryodan sonra değişiklikler gönderilir ve sıfırdan açılan ikinci
 * cihazın aynı kayıtları gördüğü denetlenir. Demo modu aynı senaryoları web paketinde çalıştırır.
 */
import { afterAll, afterEach, expect } from 'vitest'
import { describeRepositoryContract } from '../../../web/src/data/repository-contract'
import { db, resetDatabase } from '../test/db'
import { closeServer, createDevice, type Device } from '../test/device'
import { signUp } from '../test/session'

let device: Device | undefined
let identity = ''

afterEach(async () => {
  if (!device) return
  const before = await device.contents()
  await device.sync.now()
  expect(device.sync.status()).toEqual({ state: 'idle', pending: 0, message: null })
  const fresh = await createDevice(identity)
  await fresh.open()
  const [own, other] = [await device.contents(), await fresh.contents()]
  expect(other).toEqual(own)
  // Tek cihazda sunucu hiçbir şeyi değiştirmez; yalnızca `updatedAt` gönderim anına uyabilir.
  const withoutTimes = (value: unknown) => JSON.parse(JSON.stringify(value, (key, v: unknown) => (key === 'updatedAt' ? undefined : v))) as unknown
  expect(withoutTimes(own)).toEqual(withoutTimes(before))
})

afterAll(async () => {
  await closeServer()
  await db.$client.end()
})

describeRepositoryContract('hesaplı sürüm (cihaz + API + PostgreSQL)', async () => {
  await resetDatabase()
  identity = (await signUp()).identity
  device = await createDevice(identity)
  await device.open()
  return device.repos
})
