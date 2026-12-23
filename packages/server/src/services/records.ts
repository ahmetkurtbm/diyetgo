/** Kayıt tablolarına ortak erişim: okuma, yazma ve her değişikliğin geçmişe işlenmesi. */
import { collectionSchemas } from '@diyetgo/shared/backup'
import type { SeedData } from '@diyetgo/shared/seed'
import { and, eq, getTableColumns, inArray, sql } from 'drizzle-orm'
import { createHash } from 'node:crypto'
import type { Db } from '../db/client'
import * as t from '../db/schema'
import { ApiError } from '../errors'

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
export type Name = keyof SeedData
/** API biçimindeki kayıt; sahip kimliği taşımaz. */
export type Row = { id: string; updatedAt: string } & Record<string, unknown>

/** Üst kayıtlar önce gelir (yabancı anahtar sırası). */
export const TABLES = {
  clients: t.clients,
  foods: t.foods,
  mealTypes: t.mealTypes,
  recipeIngredients: t.recipeIngredients,
  measurements: t.measurements,
  mealPlans: t.mealPlans,
  planMeals: t.planMeals,
  planMealItems: t.planMealItems,
  appointments: t.appointments,
  clientGoals: t.clientGoals,
  clientMedications: t.clientMedications,
  clientConditions: t.clientConditions,
  clientRecommendations: t.clientRecommendations,
} satisfies Record<Name, unknown>
export const NAMES = Object.keys(TABLES) as Name[]

/** Tablo türü döngüde bilinmediği için ortak sütunları olan tek türe indirgenir. */
export const tableOf = (name: Name) => TABLES[name] as unknown as typeof t.clients
export const keyOf = (name: string, id: string) => `${name}:${id}`

const ROWS_PER_INSERT = 1000
const HISTORY_DAYS = 90

/**
 * Örnek kayıtların kimliği her demoda aynıdır; olduğu gibi yazılsa iki diyetisyenin kayıtları çakışırdı.
 * Yeni kimlik sahibe ve eski kimliğe bağlıdır: aynı yedek ikinci kez yüklenince kayıtlar çoğalmaz.
 */
export function ownId(ownerId: string, name: Name, id: string): string {
  const hex = createHash('sha256').update(`${ownerId}:${name}:${id.toLowerCase()}`).digest('hex')
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

const iso = (value: string) => new Date(value).toISOString()

/** Veritabanı satırını API kaydına çevirir: zamanlar ISO 8601 (`Z`), öğün saati `HH:MM`, sahip kimliği çıkarılır. */
export function toRecord(row: object): Row {
  const { ownerId: _owner, ...out } = row as Record<string, unknown>
  for (const key of ['createdAt', 'updatedAt', 'archivedAt', 'startsAt', 'endsAt']) {
    if (typeof out[key] === 'string') out[key] = iso(out[key])
  }
  if (typeof out.time === 'string') out.time = out.time.slice(0, 5)
  return out as Row
}

/** Aynı kayıt mı? Zamanı farklıysa değildir: plan ve tarifin zamanı, parçaları değişince de ilerler. */
export function sameRecord(name: Name, a: Row, b: Row): boolean {
  const text = (row: Row) => JSON.stringify(collectionSchemas[name].parse(row))
  return text(a) === text(b)
}

/**
 * Diyetisyenin hesap satırını işlem sonuna kadar kilitler ve son sürümü döndürür. Kayıtları değiştiren
 * veya eşitleyen her işlem bununla başlar; böylece sürümler, işlemlerin bittiği sırayla artar.
 */
export async function lockAccount(tx: Tx, ownerId: string): Promise<number> {
  const [row] = await tx.select({ revision: t.users.revision }).from(t.users).where(eq(t.users.id, ownerId)).for('update')
  if (!row) throw new ApiError('unauthorized', 'Hesap bulunamadı. Lütfen yeniden giriş yapın.')
  return row.revision
}

export async function loadRows(tx: Tx, ownerId: string, name: Name, ids: string[]): Promise<Map<string, Row>> {
  if (ids.length === 0) return new Map()
  const table = tableOf(name)
  const rows = await tx.select().from(table).where(and(eq(table.ownerId, ownerId), inArray(table.id, ids)))
  return new Map(rows.map((row) => [row.id, toRecord(row)]))
}

export async function childrenOf(tx: Tx, ownerId: string, name: Name, field: string, parentIds: string[]): Promise<Row[]> {
  const table = tableOf(name)
  const column = (table as unknown as Record<string, typeof t.clients.id>)[field]!
  return (await tx.select().from(table).where(and(eq(table.ownerId, ownerId), inArray(column, parentIds)))).map(toRecord)
}

/** `automatic`: değişikliği kullanıcı değil sunucu yaptı. */
export type Origin = { at: string; touched?: boolean; automatic?: boolean }

/** Bir işlemin yazdıkları. `finish` hepsini tek sürüm olarak geçmişe işler. */
export function createWriter(tx: Tx, ownerId: string, revision: number, device: string | null = null) {
  const log = new Map<string, typeof t.recordChanges.$inferInsert>()

  function note(name: Name, recordId: string, deleted: boolean, previous: Row | undefined, by: Origin) {
    const key = keyOf(name, recordId)
    // Aynı işlemde iki kez değişen kaydın geçmişinde ilk hâli kalır.
    const first = log.get(key)
    log.set(key, { ownerId, revision: revision + 1, collection: name, recordId, deleted, previous: first ? first.previous : (previous ?? null), device: by.automatic ? null : device, touched: by.touched ?? false, changedAt: by.at })
  }

  return {
    /** Kayıtları ekler veya bütünüyle değiştirir. */
    async put(name: Name, rows: Row[], origin: (row: Row) => Origin) {
      const table = tableOf(name)
      const { id: _id, ownerId: _owner, ...columns } = getTableColumns(table)
      const set = Object.fromEntries(Object.entries(columns).map(([key, column]) => [key, sql`excluded.${sql.identifier(column.name)}`]))
      const existing = await loadRows(tx, ownerId, name, rows.map((row) => row.id))
      for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
        const chunk = rows.slice(i, i + ROWS_PER_INSERT)
        const written = await tx
          .insert(table)
          .values(chunk.map((row) => ({ ...row, ownerId })) as unknown as (typeof table.$inferInsert)[])
          .onConflictDoUpdate({ target: table.id, set, setWhere: eq(table.ownerId, ownerId) })
          .returning({ id: table.id })
        // Kimlik başka bir diyetisyenin kaydına ait.
        if (written.length !== chunk.length) throw new ApiError('validation', 'Geçersiz kayıt kimliği.')
      }
      for (const row of rows) note(name, row.id, false, existing.get(row.id), origin(row))
    },

    /** Yalnızca hesapta bulunmayan kayıtları ekler; eklenenlerin kimliklerini döndürür. */
    async addMissing(name: Name, rows: Row[]): Promise<Set<string>> {
      const table = tableOf(name)
      const added = new Set<string>()
      for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
        const chunk = rows.slice(i, i + ROWS_PER_INSERT).map((row) => ({ ...row, ownerId })) as unknown as (typeof table.$inferInsert)[]
        for (const { id } of await tx.insert(table).values(chunk).onConflictDoNothing().returning({ id: table.id })) added.add(id)
      }
      const at = new Date().toISOString()
      for (const id of added) note(name, id, false, undefined, { at, automatic: true })
      return added
    },

    /** Kayıtları siler; birlikte silinen alt kayıtlar da `rows` içinde ayrıca verilmelidir. */
    async remove(name: Name, rows: Row[], origin: (row: Row) => Origin) {
      if (rows.length === 0) return
      const table = tableOf(name)
      await tx.delete(table).where(and(eq(table.ownerId, ownerId), inArray(table.id, rows.map((row) => row.id))))
      for (const row of rows) note(name, row.id, true, row, origin(row))
    },

    /** Değişiklik olduysa sürümü artırır ve yeni sürümü döndürür. */
    async finish(): Promise<number> {
      if (log.size === 0) return revision
      const rows = [...log.values()]
      for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) await tx.insert(t.recordChanges).values(rows.slice(i, i + ROWS_PER_INSERT))
      await tx.update(t.users).set({ revision: revision + 1 }).where(eq(t.users.id, ownerId))
      await tx.delete(t.recordChanges).where(and(eq(t.recordChanges.ownerId, ownerId), sql`${t.recordChanges.loggedAt} < now() - make_interval(days => ${HISTORY_DAYS})`))
      return revision + 1
    },
  }
}
export type Writer = ReturnType<typeof createWriter>
