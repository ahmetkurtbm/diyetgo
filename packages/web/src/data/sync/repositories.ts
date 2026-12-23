/**
 * Hesaplı sürüm: ekranlar cihazdaki kopyayla çalışır, değişiklikler arka planda sunucuyla eşitlenir.
 * İnternet yokken de her şey kaydedilir; bağlantı gelince sırayla gönderilir.
 */
import { clientLimitMessage, PLAN_EXPIRED_MESSAGE, planPackage, type DraftMeal, type Plan } from '@diyetgo/shared'
import { BACKUP_VERSION } from '@diyetgo/shared/backup'
import { planState } from '../../lib/plan'
import { createRequest } from '../api/http'
import { createPushApi } from '../api/push'
import { clientRecordKeys, createLocalRepositories, type LocalStore } from '../local/repositories'
import { RepositoryError, type AccountControls, type AccountInfo, type OnlineControls, type Repositories, type SyncControls, type SyncStatus } from '../repositories'
import { openDeviceDatabase, type Changes, type DeviceDatabase, type Name, type Row } from './database'
import { openSyncedStore, type Message, type SyncedStore } from './store'

/** Cihazda kopya varsa sunucunun yanıtı açılışta en çok bu kadar beklenir. */
const OPEN_TIMEOUT_MS = 4_000
/** Art arda yapılan değişiklikler tek istekte gitsin. */
const SAVE_DELAY_MS = 800
/** Yapay zekâ yanıtı uzun sürebilir. */
const DRAFT_TIMEOUT_MS = 115_000
/** Ödeme kuruluşuna birkaç istek gidebilir. */
const BILLING_TIMEOUT_MS = 60_000
/** Uygulama açık dururken başka cihazdaki değişiklikler bu aralıkla alınır; ekrana dönünce hemen alınır. */
const REFRESH_MS = 10 * 60_000
const RETRY_MS = [5_000, 15_000, 60_000]
/** Sunucunun sınırları: istek başına 500 değişiklik, 4 MB. */
const MAX_CHANGES = 400
const MAX_CHARS = 1_000_000

type SyncResponse = { revision: number; reset: boolean; records: { collection: Name; record: Row }[]; removed: { collection: Name; id: string }[] }
type SnapshotResponse = { revision: number; records: SyncResponse['records']; next: string | null }

/** Üst kayıtlar önce eklenir, sonra silinir. */
const PARENTS_FIRST: Name[] = ['clients', 'foods', 'mealTypes', 'recipeIngredients', 'mealPlans', 'planMeals', 'planMealItems']
const order = (name: Name) => (PARENTS_FIRST.includes(name) ? PARENTS_FIRST.indexOf(name) : PARENTS_FIRST.length)

const isError = (error: unknown, code: RepositoryError['code']) => error instanceof RepositoryError && error.code === code

export type SyncedOptions = {
  baseUrl?: string
  fetch?: typeof fetch
  /** Açılışta oturum yoksa çağrılır (giriş sayfasına gider). */
  onUnauthorized?: () => void
  /** Cihazdaki hesap değişti; uygulama baştan açılmalı. */
  reload?: () => void
  now?: () => Date
  indexedDB?: IDBFactory
  /** Aynı tarayıcının sekmeleri arasındaki kanal; testler ayrı cihazları ayırmak için `null` verir. */
  channel?: BroadcastChannel | null
  /** `false` ise yalnızca `sync.now()` ile eşitlenir. */
  automatic?: boolean
}

export function createSyncedRepositories(options: SyncedOptions = {}): Repositories {
  const reload = options.reload ?? (() => window.location.reload())
  const now = options.now ?? (() => new Date())
  const channel = options.channel === undefined ? new BroadcastChannel('diyetgo') : options.channel
  const automatic = options.automatic ?? true

  let database: Promise<DeviceDatabase> | undefined
  let store: SyncedStore | undefined
  let plan: Plan | null = null
  let closed = false
  const request = createRequest({ ...options, accountId: () => store?.accountId })

  const dataListeners = new Set<() => void>()
  const closeListeners = new Set<() => void>()
  const statusListeners = new Set<() => void>()
  let status: SyncStatus = { state: 'idle', pending: 0, message: null }
  let timer: ReturnType<typeof setTimeout> | undefined
  let failures = 0

  function setStatus(next: Partial<SyncStatus>) {
    const pending = store?.pending().length ?? 0
    const updated = { ...status, ...next, pending }
    if (updated.state === status.state && updated.pending === status.pending && updated.message === status.message) return
    status = updated
    for (const listener of statusListeners) listener()
  }

  const openDatabase = () =>
    (database ??= openDeviceDatabase(options.indexedDB).catch(() => {
      database = undefined
      throw new RepositoryError('storage', 'Bu tarayıcı kayıtları cihazda saklayamıyor. Gizli pencere kullanıyorsanız normal pencerede açın.')
    }))

  const opened = (): SyncedStore => {
    if (!store) throw new RepositoryError('storage', 'Kayıtlar henüz hazır değil. Sayfayı yenileyin.')
    return store
  }

  /** Ekranların kullandığı depo; hesap açılınca asıl depoya bağlanır. */
  const local: LocalStore = {
    read: () => opened().read(),
    write(data) {
      // Süre çevrimdışıyken de dolar; denetim yazma anındaki saate göredir.
      if (plan && planState(plan, now()).expired) throw new RepositoryError('restricted', PLAN_EXPIRED_MESSAGE)
      const limit = (plan && planPackage(plan)?.clientLimit) ?? null
      if (limit !== null) {
        const active = ({ clients }: typeof data) => clients.filter((client) => !client.archivedAt).length
        if (active(data) > limit && active(data) > active(opened().read())) throw new RepositoryError('restricted', clientLimitMessage(limit))
      }
      return opened().write(data)
    },
    subscribe(listener) {
      dataListeners.add(listener)
      return () => dataListeners.delete(listener)
    },
  }

  if (channel) {
    channel.onmessage = ({ data: message }: MessageEvent<Message>) => {
      if (!store || message.accountId !== store.accountId) return
      if (message.type === 'closed') {
        // Sayfa yenilenmez: çıkış henüz tamamlanmadıysa kayıtlar yeniden indirilirdi.
        close()
        for (const listener of closeListeners) listener()
        return
      }
      store.apply(message)
      setStatus({})
    }
  }

  function close() {
    closed = true
    clearTimeout(timer)
    store = undefined
    setStatus({ state: 'idle', message: null })
  }

  /** Bu tarayıcıda başka biri giriş yapmış; uygulama onun hesabıyla baştan açılır. */
  async function switchAccount() {
    closed = true
    clearTimeout(timer)
    await openDatabase().then((db) => db.forgetLast())
    reload()
  }

  /** Hesaba ait bir isteği yapar; sunucu "başka hesap" derse uygulama yeniden açılır. */
  async function forAccount<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      if (isError(error, 'conflict')) await switchAccount()
      throw error
    }
  }

  // ---------- Eşitleme ----------

  function schedule(delay: number) {
    clearTimeout(timer)
    if (automatic && !closed) timer = setTimeout(() => void syncNow(), delay)
  }

  const toChanges = (records: SyncResponse['records'], removed: SyncResponse['removed'] = []): Changes => ({
    put: records.map(({ collection, record }) => [collection, record]),
    remove: removed.map(({ collection, id }) => [collection, id]),
  })

  async function takeSnapshot(target: SyncedStore) {
    const records: SyncResponse['records'] = []
    let revision: number | undefined
    let after: string | null = null
    do {
      const page: SnapshotResponse = await request('GET', `/sync/snapshot${after ? `?after=${encodeURIComponent(after)}` : ''}`)
      revision ??= page.revision
      records.push(...page.records)
      after = page.next
    } while (after)
    await target.receive(toChanges(records), [], revision, true)
  }

  /** Sıradaki istekte gidecek değişiklikler. */
  function nextBatch(target: SyncedStore) {
    const waiting = target.pending().sort((a, b) => {
      if (!a.row !== !b.row) return a.row ? -1 : 1
      return a.row ? order(a.key[0]) - order(b.key[0]) : order(b.key[0]) - order(a.key[0])
    })
    const batch: { entry: (typeof waiting)[number]; change: object }[] = []
    let size = 0
    for (const entry of waiting) {
      const change = { collection: entry.key[0], id: entry.key[1], changedAt: entry.mark.at, base: entry.mark.base, touched: entry.mark.touched, record: entry.row ?? null }
      size += JSON.stringify(change).length
      if (batch.length > 0 && (batch.length === MAX_CHANGES || size > MAX_CHARS)) break
      batch.push({ entry, change })
    }
    return { batch, complete: batch.length === waiting.length }
  }

  async function exchange(target: SyncedStore) {
    if (target.cursor() === null) await takeSnapshot(target)
    for (let complete = false; !complete && !closed; ) {
      const next = nextBatch(target)
      complete = next.complete
      const response = await request<SyncResponse>('POST', '/sync', {
        json: JSON.stringify({ device: target.device(), cursor: target.cursor(), sentAt: now().toISOString(), complete, changes: next.batch.map(({ change }) => change) }),
      })
      const sent = next.batch.map(({ entry }) => ({ key: entry.key, mark: entry.mark }))
      if (response.reset) {
        // Gönderilenler sunucuya işlendi; işaretleri kalkar, ardından bütün kayıtlar yeniden alınır.
        await target.receive({ put: [], remove: [] }, sent, target.cursor()!, false)
        await takeSnapshot(target)
      } else {
        await target.receive(toChanges(response.records, response.removed), sent, response.revision, false)
      }
    }
  }

  /** Aynı anda tek eşitleme çalışır; başka sekmeninki bitince bu sekme güncel sürümden sürdürür. */
  const exclusively = (run: () => Promise<void>) => (channel && navigator.locks ? navigator.locks.request('diyetgo-sync', run) : run())

  let running: Promise<void> | undefined
  function syncNow(): Promise<void> {
    running ??= syncOnce().finally(() => (running = undefined))
    return running
  }

  async function syncOnce() {
    const target = store
    if (!target || closed) return
    clearTimeout(timer)
    // Bağlantı yokken arka plandaki denemeler göstergeyi titretmesin.
    if (failures === 0) setStatus({ state: 'syncing', message: null })
    try {
      await exclusively(() => exchange(target))
      failures = 0
      setStatus({ state: 'idle', message: null })
      // Eşitleme sürerken yapılan değişiklikler hemen ardından gönderilir.
      schedule(status.pending > 0 ? SAVE_DELAY_MS : REFRESH_MS)
    } catch (error) {
      if (closed) return
      if (isError(error, 'conflict')) return switchAccount()
      if (isError(error, 'unauthorized')) return setStatus({ state: 'signed_out', message: null })
      const offline = isError(error, 'offline')
      setStatus({ state: offline ? 'offline' : 'error', message: error instanceof RepositoryError ? error.message : 'Kayıtlar eşitlenemedi. Sayfayı yenileyin.' })
      schedule(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]!)
    }
  }

  /** Süren eşitleme istekten önce başlamış olabilir; bittikten sonra yenisi çalıştırılır. */
  async function syncFresh() {
    await running
    await syncNow()
  }

  /** Sunucuda silinen danışanın kayıtlarını, bekleyen değişiklikleriyle birlikte cihazdan kaldırır. */
  async function dropClient(id: string) {
    const target = store
    if (!target) return
    await exclusively(async () => {
      const keys = clientRecordKeys(target.read(), id)
      const removed = new Set(keys.map((key) => key.join(':')))
      const sent = target.pending().filter((entry) => removed.has(entry.key.join(':')))
      await target.receive({ put: [], remove: keys }, sent, target.cursor()!, false)
    })
    setStatus({})
  }

  async function eraseClient(id: string) {
    await syncFresh()
    try {
      await forAccount(() => request('DELETE', `/clients/${encodeURIComponent(id)}`))
    } catch (error) {
      if (isError(error, 'offline')) throw new RepositoryError('offline', 'Kalıcı silme için internet bağlantısı gerekir.')
      throw error
    }
    // Sunucuda silindi: cihaz güncellenemezse de hata gösterilmez, sonraki eşitleme alır.
    await dropClient(id).catch(() => undefined)
    await syncFresh()
  }

  // ---------- Hesap ----------

  async function openAccount(db: DeviceDatabase, info: AccountInfo): Promise<AccountInfo> {
    store = await openSyncedStore(db, info.id, {
      now,
      send: (message) => channel?.postMessage(message),
      onSaved: () => {
        setStatus({})
        // Oturum kapalıyken veya sunucu reddettiğinde her tuşta yeniden denenmez.
        if (status.state !== 'signed_out') schedule(status.state === 'offline' ? RETRY_MS[0]! : SAVE_DELAY_MS)
      },
    })
    store.subscribe(() => {
      for (const listener of dataListeners) listener()
    })
    closed = false
    // Eski cihaz kayıtlarında plan ve onay alanları yoktur.
    plan = info.plan ?? null
    return { ...info, plan, termsVersion: info.termsVersion ?? null }
  }

  let listening = false
  function listen() {
    if (!automatic || listening) return
    listening = true
    window.addEventListener('online', () => void syncNow())
    window.addEventListener('offline', () => setStatus({ state: 'offline', message: null }))
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void syncNow()
    })
    // Tarayıcı yer açmak için gönderilmemiş kayıtları silmesin.
    void navigator.storage?.persist?.().catch(() => false)
  }

  async function forget() {
    const accountId = store?.accountId
    close()
    if (accountId === undefined) return
    await (await openDatabase()).forget(accountId)
    channel?.postMessage({ type: 'closed', accountId } satisfies Message)
  }

  async function open(): Promise<AccountInfo> {
    const db = await openDatabase()
    const last = await db.lastAccount()
    const usable = last && last.cursor !== null ? last : undefined
    let info: AccountInfo
    try {
      info = await request<AccountInfo>('GET', '/me', { timeoutMs: usable ? OPEN_TIMEOUT_MS : undefined })
    } catch (error) {
      if (isError(error, 'unauthorized')) options.onUnauthorized?.()
      if (!usable || !isError(error, 'offline')) throw error
      const { cursor: _cursor, ...offlineInfo } = usable
      const account = await openAccount(db, offlineInfo)
      setStatus({ state: 'offline', message: null })
      listen()
      schedule(RETRY_MS[0]!)
      return account
    }
    await db.signIn(info)
    const account = await openAccount(db, info)
    // Yeni cihazda kayıtlar gelmeden boş ekran gösterilmez.
    if (store!.cursor() === null) await exclusively(() => exchange(store!))
    listen()
    if (automatic) void syncNow()
    return account
  }

  let opening: Promise<AccountInfo> | undefined
  const account: AccountControls = {
    open: () => (opening ??= open().finally(() => (opening = undefined))),

    async importBackup(text) {
      const result = await forAccount(() => request<{ added: number; existing: number }>('POST', '/import', { json: text }))
      await syncNow()
      return result
    },

    async exportBackup() {
      // Gönderilemese de cihazdaki kopya verilir.
      await syncFresh()
      return JSON.stringify({ version: BACKUP_VERSION, seededAt: now().toISOString(), data: opened().read() })
    },

    async addStarterFoods() {
      const result = await forAccount(() => request<{ added: number; existing: number }>('POST', '/foods/starter'))
      await syncFresh()
      return result
    },

    async acceptTerms(version) {
      const accountId = opened().accountId
      await forAccount(() => request('POST', '/terms', { json: JSON.stringify({ version }) }))
      // Cihaza yazılamasa da onay sunucudadır.
      await openDatabase()
        .then((db) => db.acceptTerms(accountId, version))
        .catch(() => undefined)
    },

    async remove() {
      await forAccount(() => request('DELETE', '/account'))
      await forget()
    },

    forgetDevice: forget,

    onClosed(listener) {
      closeListeners.add(listener)
      return () => closeListeners.delete(listener)
    },
  }

  const sync: SyncControls = {
    status: () => status,
    subscribe(listener) {
      statusListeners.add(listener)
      return () => statusListeners.delete(listener)
    },
    now: syncNow,
  }

  /** Yeni kayıt sunucuya ulaşmadan ona bağlı işlem yapılamaz; önce bekleyenler gönderilir. */
  async function afterSync<T>(run: () => Promise<T>): Promise<T> {
    if (opened().pending().length > 0) await syncFresh()
    return forAccount(run)
  }
  const path = (kind: 'clients' | 'plans', id: string, action: string) => `/${kind}/${encodeURIComponent(id)}/${action}`

  const online: OnlineControls = {
    clientAccess: (id) => afterSync(() => request('GET', path('clients', id, 'access'))),
    invite: (id) => afterSync(() => request('POST', path('clients', id, 'access'))),
    revokeAccess: (id) => forAccount(() => request('DELETE', path('clients', id, 'access'))),
    planShare: (id) => afterSync(() => request('GET', path('plans', id, 'share'))),
    setPlanShare: (id, shared) => afterSync(() => request('POST', path('plans', id, 'share'), { json: JSON.stringify({ shared }) })),
    booking: () => forAccount(() => request('GET', '/booking')),
    saveBooking: (settings) => forAccount(() => request('POST', '/booking', { json: JSON.stringify(settings) })),
    appointmentRequests: () => forAccount(() => request('GET', '/booking/requests')),
    async decideRequest(id, accept) {
      // Bu saatteki henüz gönderilmemiş randevu da çakışma denetimine girsin.
      await afterSync(() => request<void>('POST', `/booking/requests/${encodeURIComponent(id)}`, { json: JSON.stringify({ accept }) }))
      if (accept) await syncFresh()
    },
    meetings: () => forAccount(() => request('GET', '/meetings')),
    setMeeting: (id, url) => afterSync(() => request('POST', `/meetings/${encodeURIComponent(id)}`, { json: JSON.stringify({ url }) })),
    billing: {
      state: () => forAccount(() => request('GET', '/billing')),
      checkout: (input) => forAccount(() => request('POST', '/billing/checkout', { json: JSON.stringify(input), timeoutMs: BILLING_TIMEOUT_MS })),
      refresh: () => forAccount(() => request('POST', '/billing/refresh', { timeoutMs: BILLING_TIMEOUT_MS })),
      cancel: () => forAccount(() => request('POST', '/billing/cancel', { timeoutMs: BILLING_TIMEOUT_MS })),
    },
    ai: () => forAccount(() => request('GET', '/ai')),
    // Yeni eklenen besinler de seçilebilsin; yanıt bir dakikayı bulabilir.
    draftPlan: async (input) => (await afterSync(() => request<{ meals: DraftMeal[] }>('POST', '/ai/draft', { json: JSON.stringify(input), timeoutMs: DRAFT_TIMEOUT_MS }))).meals,
    push: createPushApi(request),
  }

  const repositories = createLocalRepositories(local, { now })
  return { ...repositories, clients: { ...repositories.clients, erase: eraseClient }, mode: 'api', demo: null, account, sync, online }
}
