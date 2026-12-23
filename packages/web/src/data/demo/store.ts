/**
 * Demo verilerinin localStorage'da saklanması.
 *
 * - Tüm veri tek anahtarda (`STORAGE_KEY`) tutulur ve her değişiklik tek `setItem` ile yazılır;
 *   birden fazla koleksiyona dokunan işlemler yarıda kalıp tutarsız veri bırakamaz.
 * - Seed yalnızca anahtar hiç yokken yazılır. Mevcut veri, bozuk veya tanınmayan sürümde olsa bile
 *   kendiliğinden ezilmez; kullanıcı açıkça sıfırlamalıdır.
 * - Sıfırlama yalnızca `diyetgo:` önekli anahtarları siler.
 */
import { istanbulDateOf } from '@diyetgo/shared'
import { BACKUP_VERSION, parseBackup, upgrade, validate, type BackupEnvelope as Envelope, type BackupError as OpenError } from '@diyetgo/shared/backup'
import { createSeedData, type SeedData as DemoData } from '@diyetgo/shared/seed'
import { RepositoryError } from '../repositories'
import { MemoryStorage } from './memory-storage'

export type { DemoData, OpenError }

export const STORAGE_KEY = 'diyetgo:demo:v1'
export const STORAGE_PREFIX = 'diyetgo:'
/** Son yedeğin zamanı; haftalık yedek hatırlatması için. */
export const BACKUP_KEY = 'diyetgo:backup:last'
export type DemoStore = {
  /** `false` ise veriler yalnızca bellekte tutulur ve sayfa yenilenince kaybolur. */
  persistent: boolean
  /** Güncel veriyi depolamadan okur; her çağrı yeni bir kopya döndürür. */
  read(): Envelope
  write(data: DemoData): void
  reset(): void
  /** Yedek dosyası içeriği. Yedek zamanını kaydetmez: dosya kaydedildikten sonra `recordBackup` çağrılır. */
  exportBackup(): string
  /** Yedeğin alındığı anı kaydeder (haftalık hatırlatma bunu kullanır). */
  recordBackup(): void
  /** Yedeği eski sürümse yükseltir, doğrular ve yükler; geçersizse `validation` hatası verir. */
  importBackup(text: string): void
  lastBackupAt(): string | null
  subscribe(listener: () => void): () => void
  /** Başka bir sekmedeki değişiklik gibi dış olayları abonelere iletir. */
  notify(): void
}

export type OpenResult = { ok: true; store: DemoStore } | { ok: false; error: OpenError }

/** Yalnızca Diyetgo'ya ait (`diyetgo:` önekli) anahtarları siler; diğer siteler/uygulamalar etkilenmez. */
export function clearDemoStorage(storage: Storage): void {
  const keys: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key?.startsWith(STORAGE_PREFIX)) keys.push(key)
  }
  for (const key of keys) storage.removeItem(key)
}

/** Kullanılabilir localStorage'ı döndürür; gizli mod veya engelleme durumunda `null`. */
export function getBrowserStorage(): Storage | null {
  try {
    const storage = window.localStorage
    const probe = `${STORAGE_PREFIX}probe`
    storage.setItem(probe, '1')
    storage.removeItem(probe)
    return storage
  } catch {
    return null
  }
}

export function openDemoStore(options: { storage: Storage | null; now?: () => Date }): OpenResult {
  const now = options.now ?? (() => new Date())
  const persistent = options.storage !== null
  const storage = options.storage ?? new MemoryStorage()
  const listeners = new Set<() => void>()

  const freshEnvelope = (): Envelope => ({
    version: BACKUP_VERSION,
    seededAt: now().toISOString(),
    data: createSeedData(istanbulDateOf(now())),
  })

  const save = (envelope: Envelope) => {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(envelope))
    } catch {
      throw new RepositoryError('storage', 'Veriler kaydedilemedi. Tarayıcı depolama alanı dolu olabilir.')
    }
  }

  const notify = () => {
    for (const listener of listeners) listener()
  }

  const raw = storage.getItem(STORAGE_KEY)
  if (raw === null) {
    save(freshEnvelope())
  } else {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return { ok: false, error: { reason: 'corrupt', message: 'Demo verileri okunamadı (bozuk veri).' } }
    }
    const upgraded = upgrade(parsed, istanbulDateOf(now()))
    const error = validate(upgraded)
    if (error) return { ok: false, error }
    // Yükseltilen veri yeni biçimde kaydedilir; eski veri yalnızca doğrulama geçtikten sonra değişir.
    if (upgraded !== parsed) save(upgraded as Envelope)
  }

  const store: DemoStore = {
    persistent,
    read() {
      const current = storage.getItem(STORAGE_KEY)
      if (current === null) throw new RepositoryError('storage', 'Demo verileri bulunamadı. Sayfayı yenileyin.')
      return JSON.parse(current) as Envelope
    },
    write(data) {
      save({ ...store.read(), data })
      notify()
    },
    reset() {
      const envelope = freshEnvelope()
      try {
        clearDemoStorage(storage)
      } catch {
        throw new RepositoryError('storage', 'Demo verileri silinemedi.')
      }
      save(envelope)
      notify()
    },
    exportBackup() {
      return JSON.stringify(store.read())
    },
    recordBackup() {
      try {
        storage.setItem(BACKUP_KEY, now().toISOString())
      } catch {
        // Yedek zamanı kaydedilemezse hatırlatma erken gelir; yedek dosyası yine geçerlidir.
      }
      // "Son yedek" bilgisini gösteren ekranlar yenilensin.
      notify()
    },
    importBackup(text) {
      const result = parseBackup(text, istanbulDateOf(now()))
      if (!result.ok) throw new RepositoryError('validation', result.message)
      save(result.envelope)
      notify()
    },
    lastBackupAt() {
      try {
        return storage.getItem(BACKUP_KEY)
      } catch {
        return null
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    notify,
  }
  return { ok: true, store }
}
