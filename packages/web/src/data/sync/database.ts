/**
 * Hesaplı sürümde kayıtların cihazdaki kopyası (IndexedDB).
 *
 * - `records`: kayıtlar; anahtar `[hesap, koleksiyon, kimlik]`.
 * - `outbox`: sunucuya gönderilecek kayıtların işaretleri; kaydın kendisi `records`'tan okunur, silinmişse orada yoktur.
 * - `accounts`: hesap bilgisi ve sunucudan en son alınan sürüm (`cursor`).
 *
 * Kayıt ve işareti tek işlemde yazılır: değişiklik ya ikisiyle birlikte kalıcıdır ya hiç yapılmamıştır.
 */
import type { SeedData } from '@diyetgo/shared/seed'
import type { AccountInfo } from '../repositories'

export type Name = keyof SeedData
export type Row = { id: string }
export type Key = [collection: Name, id: string]
export type Mark = { /** Her değişiklikte yenilenir; gönderim sürerken yeniden değişen kayıt böyle anlaşılır. */ version: string; at: string; /** Kayıt değişirken görülen sunucu sürümü; sunucu çakışmayı buna göre bulur. */ base: number; /** Kaydın yalnızca parçaları değişti. */ touched: boolean }
export type Entry = { key: Key; mark: Mark }
export type StoredAccount = AccountInfo & { /** İlk alım bitene kadar `null`. */ cursor: number | null; /** Bu cihazın kimliği; sunucu kendi gönderdiklerimizi çakışma saymaz. */ device: string }
export type Changes = { put: [Name, Row][]; remove: Key[] }

type StoreName = 'accounts' | 'records' | 'outbox' | 'settings'
const STORES: StoreName[] = ['accounts', 'records', 'outbox', 'settings']

const wait = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('IndexedDB hatası'))
  })

/** Hesaba ait anahtarların aralığı: dizi, bütün metinlerden sonra sıralanır. */
const ofAccount = (accountId: string) => IDBKeyRange.bound([accountId], [accountId, []])

export async function openDeviceDatabase(factory: IDBFactory = indexedDB, name = 'diyetgo') {
  const request = factory.open(name, 1)
  request.onupgradeneeded = () => {
    request.result.createObjectStore('accounts', { keyPath: 'id' })
    for (const store of ['records', 'outbox', 'settings'] as const) request.result.createObjectStore(store)
  }
  const db = await wait(request)
  // Başka sekme veritabanını yükseltmek isterse engel olunmaz.
  db.onversionchange = () => db.close()

  /** `run` içindeki istekler tek işlemdir; işlem kalıcı olunca tamamlanır. */
  async function transact<T>(mode: IDBTransactionMode, run: (store: (name: StoreName) => IDBObjectStore) => Promise<T>): Promise<T> {
    const tx = db.transaction(STORES, mode, { durability: 'strict' })
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB işlemi iptal edildi'))
    })
    done.catch(() => undefined)
    try {
      const result = await run((store) => tx.objectStore(store))
      await done
      return result
    } catch (error) {
      try {
        tx.abort()
      } catch {
        // İşlem zaten bitmiş veya iptal edilmiş.
      }
      throw error
    }
  }

  function writeRecords(store: (name: StoreName) => IDBObjectStore, accountId: string, { put, remove }: Changes) {
    for (const [collection, row] of put) store('records').put(row, [accountId, collection, row.id])
    for (const [collection, id] of remove) store('records').delete([accountId, collection, id])
  }

  return {
    close: () => db.close(),

    lastAccount: () =>
      transact('readonly', async (store) => {
        const id = await wait<string | undefined>(store('settings').get('lastAccount'))
        return id === undefined ? undefined : await wait<StoredAccount | undefined>(store('accounts').get(id))
      }),

    /**
     * Girişi bu cihaza işler. Cihazda kalmış başka hesapların kopyası silinir; gönderilmemiş değişikliği
     * olan hesap, sahibi yeniden girince gönderebilsin diye kalır. Aynı kişinin eski hesabı (verilerini
     * başka cihazda silmişse) her durumda silinir.
     */
    signIn: (info: AccountInfo) =>
      transact('readwrite', async (store) => {
        for (const other of await wait<StoredAccount[]>(store('accounts').getAll())) {
          if (other.id === info.id) continue
          const waiting = await wait(store('outbox').count(ofAccount(other.id)))
          if (waiting > 0 && other.email !== info.email) continue
          store('records').delete(ofAccount(other.id))
          store('outbox').delete(ofAccount(other.id))
          store('accounts').delete(other.id)
        }
        const existing = await wait<StoredAccount | undefined>(store('accounts').get(info.id))
        store('accounts').put({ ...info, cursor: existing?.cursor ?? null, device: existing?.device ?? crypto.randomUUID() })
        store('settings').put(info.id, 'lastAccount')
      }),

    /** Başka biri giriş yapmış: bu hesap, sunucu onaylamadan bir daha kendiliğinden açılmaz. */
    forgetLast: () => transact('readwrite', async (store) => void store('settings').delete('lastAccount')),

    acceptTerms: (accountId: string, termsVersion: string) =>
      transact('readwrite', async (store) => {
        const account = await wait<StoredAccount | undefined>(store('accounts').get(accountId))
        if (account) store('accounts').put({ ...account, termsVersion })
      }),

    load: (accountId: string) =>
      transact('readonly', async (store) => {
        const [recordKeys, rows, markKeys, marks, account] = await Promise.all([
          wait(store('records').getAllKeys(ofAccount(accountId))),
          wait<Row[]>(store('records').getAll(ofAccount(accountId))),
          wait(store('outbox').getAllKeys(ofAccount(accountId))),
          wait<Mark[]>(store('outbox').getAll(ofAccount(accountId))),
          wait<StoredAccount | undefined>(store('accounts').get(accountId)),
        ])
        const keyAt = (keys: IDBValidKey[], i: number) => (keys[i] as [string, Name, string]).slice(1) as Key
        return {
          account,
          records: rows.map((row, i) => [keyAt(recordKeys, i)[0], row] as [Name, Row]),
          outbox: marks.map((mark, i) => ({ key: keyAt(markKeys, i), mark })),
        }
      }),

    /** Kullanıcının değişikliği: kayıtlar ve gönderim işaretleri. */
    save: (accountId: string, changes: Changes, marked: Entry[], unmarked: Key[]) =>
      transact('readwrite', async (store) => {
        // Bu sekme açıkken başka sekmeden çıkış yapılmışsa cihaza yeniden veri yazılmaz.
        if ((await wait(store('accounts').count(accountId))) === 0) throw new Error('Hesap bu cihazdan kaldırılmış')
        writeRecords(store, accountId, changes)
        for (const { key, mark } of marked) store('outbox').put(mark, [accountId, ...key])
        for (const key of unmarked) store('outbox').delete([accountId, ...key])
      }),

    /**
     * Sunucudan gelenleri işler. Gönderilen işaretler, kayıt bu arada yeniden değişmediyse kalkar;
     * bekleyen değişikliği olan kayda dokunulmaz. `replace` ise gelmeyen kayıtlar silinir.
     * Gerçekten uygulanan değişiklikleri döndürür.
     */
    receive: (accountId: string, incoming: Changes, sent: Entry[], cursor: number, replace: boolean): Promise<Changes> =>
      transact('readwrite', async (store) => {
        const account = await wait<StoredAccount | undefined>(store('accounts').get(accountId))
        if (!account) throw new Error('Hesap bu cihazdan kaldırılmış')
        for (const { key, mark } of sent) {
          const current = await wait<Mark | undefined>(store('outbox').get([accountId, ...key]))
          if (current?.version === mark.version) store('outbox').delete([accountId, ...key])
        }
        const waiting = new Set((await wait(store('outbox').getAllKeys(ofAccount(accountId)))).map((key) => (key as string[]).slice(1).join(':')))
        const free = ([collection, id]: Key) => !waiting.has(`${collection}:${id}`)
        const remove = [...incoming.remove]
        if (replace) {
          const kept = new Set(incoming.put.map(([collection, row]) => `${collection}:${row.id}`))
          for (const key of await wait(store('records').getAllKeys(ofAccount(accountId)))) {
            const own = (key as [string, Name, string]).slice(1) as Key
            if (!kept.has(own.join(':'))) remove.push(own)
          }
        }
        const applied = { put: incoming.put.filter(([collection, row]) => free([collection, row.id])), remove: remove.filter(free) }
        writeRecords(store, accountId, applied)
        store('accounts').put({ ...account, cursor })
        return applied
      }),

    forget: (accountId: string) =>
      transact('readwrite', async (store) => {
        store('records').delete(ofAccount(accountId))
        store('outbox').delete(ofAccount(accountId))
        store('accounts').delete(accountId)
        store('settings').delete('lastAccount')
      }),
  }
}

export type DeviceDatabase = Awaited<ReturnType<typeof openDeviceDatabase>>
