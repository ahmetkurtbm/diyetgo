/**
 * Açık hesabın kayıtları: ekranlar bellekten okur, her değişiklik önce cihazdaki veritabanına yazılır.
 * Aynı hesap birden çok sekmede açıksa sekmeler değişiklikleri birbirine kanaldan iletir.
 */
import { collectionSchemas } from '@diyetgo/shared/backup'
import type { LocalData, LocalStore } from '../local/repositories'
import { RepositoryError } from '../repositories'
import type { Changes, DeviceDatabase, Entry, Key, Mark, Name, Row } from './database'

/** Üst kaydı silinince sunucunun da sildiği kayıtlar; bunların silinmesi ayrıca gönderilmez. */
const PART_OF: Partial<Record<Name, { field: string; parent: Name }>> = {
  recipeIngredients: { field: 'recipeId', parent: 'foods' },
  planMeals: { field: 'mealPlanId', parent: 'mealPlans' },
  planMealItems: { field: 'planMealId', parent: 'planMeals' },
}

const NAMES = Object.keys(collectionSchemas) as Name[]
const text = ([collection, id]: Key) => `${collection}:${id}`

export type Message =
  | { type: 'saved'; accountId: string; changes: Changes; marked: Entry[]; unmarked: Key[] }
  | { type: 'received'; accountId: string; changes: Changes; sent: Entry[]; cursor: number }
  | { type: 'closed'; accountId: string }

export type SyncedStore = LocalStore & {
  accountId: string
  cursor(): number | null
  device(): string
  /** Gönderilmeyi bekleyenler; `row` yoksa kayıt silinmiştir. */
  pending(): { key: Key; mark: Mark; row: Row | undefined }[]
  receive(incoming: Changes, sent: Entry[], cursor: number, replace: boolean): Promise<void>
  /** Başka sekmenin yaptığı değişikliği bu sekmenin belleğine işler. */
  apply(message: Message): void
}

export async function openSyncedStore(database: DeviceDatabase, accountId: string, options: { now?: () => Date; send?: (message: Message) => void; onSaved?: () => void } = {}): Promise<SyncedStore> {
  const now = options.now ?? (() => new Date())
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }

  let rows = new Map<Name, Map<string, Row>>()
  let outbox = new Map<string, Entry>()
  let cursor: number | null = null
  let device = ''

  async function load() {
    const stored = await database.load(accountId)
    rows = new Map(NAMES.map((name) => [name, new Map()]))
    for (const [name, row] of stored.records) rows.get(name)?.set(row.id, row)
    outbox = new Map(stored.outbox.map((entry) => [text(entry.key), entry]))
    cursor = stored.account?.cursor ?? null
    device = stored.account?.device ?? ''
  }
  await load()

  function change({ put, remove }: Changes) {
    for (const [name, row] of put) rows.get(name)?.set(row.id, row)
    for (const [name, id] of remove) rows.get(name)?.delete(id)
  }

  /** Bekleyen değişikliği olan kayıt sunucudan gelenle ezilmez. */
  function changeUnlessPending({ put, remove }: Changes) {
    change({ put: put.filter(([name, row]) => !outbox.has(text([name, row.id]))), remove: remove.filter((key) => !outbox.has(text(key))) })
  }

  function mark(marked: Entry[], unmarked: Key[]) {
    for (const entry of marked) outbox.set(text(entry.key), entry)
    for (const key of unmarked) outbox.delete(text(key))
  }

  function settle(sent: Entry[]) {
    for (const entry of sent) if (outbox.get(text(entry.key))?.mark.version === entry.mark.version) outbox.delete(text(entry.key))
  }

  /** `data`nın bellektekinden farkı. Kayıtlar düz nesnelerdir; iç alanları yerinde değiştirilmez. */
  function difference(data: LocalData): Changes {
    const changes: Changes = { put: [], remove: [] }
    for (const name of NAMES) {
      const current = rows.get(name)!
      const kept = new Set<string>()
      for (const row of data[name] as Row[]) {
        kept.add(row.id)
        const old = current.get(row.id) as Record<string, unknown> | undefined
        if (!old || Object.entries(row).some(([field, value]) => old[field] !== value)) changes.put.push([name, row])
      }
      for (const id of current.keys()) if (!kept.has(id)) changes.remove.push([name, id])
    }
    return changes
  }

  /** Planın veya tarifin parçaları değişince kendisinin yalnızca zamanı ilerler. */
  function onlyTouched(name: Name, row: Row): boolean {
    const old = rows.get(name)!.get(row.id) as Record<string, unknown> | undefined
    return old !== undefined && Object.entries(row).every(([field, value]) => field === 'updatedAt' || old[field] === value)
  }

  return {
    accountId,
    cursor: () => cursor,
    device: () => device,
    read: () => Object.fromEntries(NAMES.map((name) => [name, [...rows.get(name)!.values()].map((row) => ({ ...row }))])) as unknown as LocalData,

    async write(data) {
      const changes = difference(data)
      if (changes.put.length === 0 && changes.remove.length === 0) return
      const removed = new Set(changes.remove.map(text))
      const isPart = ([name, id]: Key) => {
        const part = PART_OF[name]
        const row = rows.get(name)!.get(id) as unknown as Record<string, string>
        return part !== undefined && removed.has(text([part.parent, row[part.field]!]))
      }
      const unmarked = changes.remove.filter(isPart)
      const [version, at] = [crypto.randomUUID(), now().toISOString()]
      const entry = (key: Key, touched: boolean): Entry => {
        const waiting = outbox.get(text(key))?.mark
        return { key, mark: { version, at, base: waiting?.base ?? cursor ?? 0, touched: touched && (waiting?.touched ?? true) } }
      }
      const marked = [...changes.put.map(([name, row]) => entry([name, row.id], onlyTouched(name, row))), ...changes.remove.filter((key) => !isPart(key)).map((key) => entry(key, false))]
      // Bellek hemen değişir ki hemen ardından yapılan işlem güncel veriyi görsün.
      change(changes)
      mark(marked, unmarked)
      try {
        await database.save(accountId, changes, marked, unmarked)
      } catch {
        await load().catch(() => undefined)
        notify()
        throw new RepositoryError('storage', 'Değişiklik bu cihaza kaydedilemedi. Depolama alanı dolu olabilir; sayfayı yenileyip tekrar deneyin.')
      }
      options.send?.({ type: 'saved', accountId, changes, marked, unmarked })
      notify()
      options.onSaved?.()
    },

    pending: () => [...outbox.values()].map(({ key, mark: value }) => ({ key, mark: value, row: rows.get(key[0])!.get(key[1]) })),

    async receive(incoming, sent, next, replace) {
      const applied = await database.receive(accountId, incoming, sent, next, replace)
      settle(sent)
      changeUnlessPending(applied)
      cursor = next
      options.send?.({ type: 'received', accountId, changes: applied, sent, cursor: next })
      notify()
    },

    apply(message) {
      if (message.type === 'saved') {
        change(message.changes)
        mark(message.marked, message.unmarked)
      } else if (message.type === 'received') {
        settle(message.sent)
        changeUnlessPending(message.changes)
        cursor = message.cursor
      }
      notify()
    },

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
