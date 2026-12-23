/**
 * Cihazlarla eşitleme. Cihaz, kayıtların bir kopyasını tutar; çevrimdışı yaptığı değişiklikleri buraya
 * gönderir ve son gördüğü sürümden (`cursor`) sonra başka cihazlarda değişenleri alır.
 *
 * Aynı kayıt iki yerde değiştiyse:
 * - İki düzenlemeden sonra yapılan geçerlidir; öbürü geçmişte kalır (`record_changes.previous`).
 * - Yalnızca parçaları değişen planın veya tarifin öbür cihazda değişen alanları korunur.
 * - Bu cihazın görmediği bir değişikliği olan veya hâlâ kullanılan kayıt silinmez.
 * - Silinmiş danışan, besin veya öğün türüne bağlı yeni kayıt gelirse silinen kayıt geri getirilir.
 * - Silinmiş planın parçaları geri gelmez; yarım plan oluşmaz.
 * - Kalıcı silinen danışan (son değişikliği silme ve eski hâli boş, bkz. `erase.ts`) geri gelmez; ona
 *   bağlı kayıtlar da kabul edilmez ve cihazdan silinir.
 */
import { addDays, idSchema, instantSchema, LIMITS } from '@diyetgo/shared'
import { collectionSchemas, REFERENCES } from '@diyetgo/shared/backup'
import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client'
import * as t from '../db/schema'
import { ApiError, parse, pgErrorCode } from '../errors'
import { CLIENT_TOLERANCE, withinClientLimit } from './plan'
import { childrenOf, createWriter, keyOf, loadRows, lockAccount, NAMES, sameRecord, tableOf, toRecord, type Name, type Row, type Tx, type Writer } from './records'

/** Bir istekte gönderilebilen değişiklik sayısı; cihaz fazlasını parça parça yollar. */
const MAX_CHANGES = 500
/** Daha fazla değişiklik varsa cihaz bütün kayıtları baştan alır. */
const MAX_DELTA = 2000
const SNAPSHOT_ROWS = 1000
/** Vercel yanıtı 4,5 MB ile sınırlar. */
const SNAPSHOT_CHARS = 1_500_000
/** Cihaz saati bundan fazla şaşıyorsa değişiklik zamanları düzeltilir. */
const CLOCK_TOLERANCE_MS = 60_000

const nameSchema = z.enum(NAMES as [Name, ...Name[]])
const requestSchema = z.object({
  /** Cihazın kendi önceki gönderimleri çakışma sayılmasın diye. */
  device: idSchema,
  cursor: z.int().min(0),
  sentAt: instantSchema,
  /** Cihazda gönderilecek başka değişiklik kalmadı. */
  complete: z.boolean(),
  changes: z
    .array(
      z.object({
        collection: nameSchema,
        id: idSchema.toLowerCase(),
        changedAt: instantSchema,
        /** Cihaz kaydı değiştirirken sunucunun hangi sürümünü görüyordu. */
        base: z.int().min(0),
        /** Kaydın yalnızca parçaları değişti. */
        touched: z.boolean(),
        record: z.unknown().nullable(),
      }),
    )
    .max(MAX_CHANGES),
})

export type SyncResult = {
  revision: number
  /** Çok fazla değişiklik var veya cihaz çok geride: bütün kayıtlar `snapshot` ile yeniden alınmalı. */
  reset: boolean
  records: { collection: Name; record: Row }[]
  removed: { collection: Name; id: string }[]
}

/** Üst kaydı silinince birlikte silinen kayıtlar. Tek başlarına bir anlamları yoktur. */
const PART_OF: Partial<Record<Name, { field: string; parent: Name }>> = {
  recipeIngredients: { field: 'recipeId', parent: 'foods' },
  planMeals: { field: 'mealPlanId', parent: 'mealPlans' },
  planMealItems: { field: 'planMealId', parent: 'planMeals' },
}
const STAYS_DELETED = new Set<Name>(['mealPlans', 'planMeals', 'planMealItems', 'recipeIngredients'])

/** Cihazın gönderdiği bir değişikliğin zamanı ve dayandığı sürüm. */
type Sent = { at: string; base: number; touched: boolean }
type Change = { revision: number; deleted: boolean; previous: Row | null; changedAt: string }
/**
 * Sunucunun kendi düzeltmesi. Kaydın zamanını değiştirmez ve çakışma sayılmaz: başka cihazda bekleyen
 * kullanıcı düzenlemesi geldiğinde geçerli olur, düzeltme gerekiyorsa yeniden yapılır.
 */
const automatic = () => ({ at: new Date().toISOString(), automatic: true })

type Quota = { mealTypeId: string; perWeek: number }

export async function sync(db: Db, ownerId: string, body: unknown, clientLimit: number | null = null): Promise<SyncResult> {
  const request = parse(requestSchema, body)

  const skew = Date.now() - Date.parse(request.sentAt)
  const offset = Math.abs(skew) > CLOCK_TOLERANCE_MS ? skew : 0
  const sent = new Map<string, Sent>()
  const upserts = new Map<Name, Row[]>()
  const deletes = new Map<Name, string[]>()
  for (const { collection, id, changedAt, base, touched, record } of request.changes) {
    const at = new Date(Math.min(Date.now(), Date.parse(changedAt) + offset)).toISOString()
    if (sent.has(keyOf(collection, id))) throw new ApiError('validation', 'Aynı kayıt iki kez gönderildi.')
    sent.set(keyOf(collection, id), { at, base, touched })
    if (record === null) {
      deletes.set(collection, [...(deletes.get(collection) ?? []), id])
      continue
    }
    const row = parse<Row>(collectionSchemas[collection] as never, record)
    if (row.id.toLowerCase() !== id) throw new ApiError('validation', 'Geçersiz kayıt kimliği.')
    upserts.set(collection, [...(upserts.get(collection) ?? []), { ...row, id, updatedAt: at }])
  }

  try {
    return await db.transaction(async (tx) => {
      const current = await lockAccount(tx, ownerId)
      const writer = createWriter(tx, ownerId, current, request.device)
      const resend = new Set<string>()
      if (request.changes.length > 0) {
        const context: Context = { tx, ownerId, writer, device: request.device, sent, resend }
        await withinClientLimit(tx, ownerId, clientLimit, CLIENT_TOLERANCE, async () => {
          await applyUpserts(context, upserts)
          await applyDeletes(context, deletes)
        })
      }
      if (request.complete && request.changes.length > 0) {
        await mergeDuplicateMeals(tx, ownerId, writer)
        await closeOverlappingGoals(tx, ownerId, writer)
      }
      const revision = await writer.finish()
      return changesSince(tx, ownerId, request.cursor, revision, resend)
    })
  } catch (error) {
    // Şemanın yakalamadığı ama veritabanının kabul etmediği değer (22: veri, 23: bütünlük kuralı).
    if (/^2[23]/.test(pgErrorCode(error) ?? '')) throw new ApiError('validation', 'Değişikliklerde veritabanının kabul etmediği bir değer var.')
    throw error
  }
}

/** Kayıtların en son değişikliği; `collection:id` anahtarıyla. */
async function latestChanges(tx: Tx, ownerId: string, ids: string[]): Promise<Map<string, Change>> {
  if (ids.length === 0) return new Map()
  const c = t.recordChanges
  const rows = await tx
    .selectDistinctOn([c.collection, c.recordId])
    .from(c)
    .where(and(eq(c.ownerId, ownerId), inArray(c.recordId, ids)))
    .orderBy(c.collection, c.recordId, desc(c.revision))
  return new Map(
    rows.map((row) => [
      keyOf(row.collection, row.recordId),
      { revision: row.revision, deleted: row.deleted, previous: row.previous as Row | null, changedAt: new Date(row.changedAt).toISOString() },
    ]),
  )
}

type Context = { tx: Tx; ownerId: string; writer: Writer; device: string; sent: Map<string, Sent>; resend: Set<string> }

/** Başka cihazların bir kayda dokunduğu son sürüm ve kaydın kendisini son değiştirmesi. */
type Others = { revision: number; editRevision: number; editedAt: string }

async function changesByOthers({ tx, ownerId, device }: Context, ids: string[]): Promise<Map<string, Others>> {
  if (ids.length === 0) return new Map()
  const c = t.recordChanges
  const edited = sql`filter (where not ${c.touched})`
  const rows = await tx
    .select({
      collection: c.collection,
      id: c.recordId,
      revision: sql<number>`max(${c.revision})`,
      editRevision: sql<number>`coalesce(max(${c.revision}) ${edited}, 0)`,
      editedAt: sql<string | null>`max(${c.changedAt}) ${edited}`,
    })
    .from(c)
    .where(and(eq(c.ownerId, ownerId), inArray(c.recordId, ids), ne(c.device, device)))
    .groupBy(c.collection, c.recordId)
  return new Map(rows.map((row) => [keyOf(row.collection, row.id), { revision: row.revision, editRevision: row.editRevision, editedAt: row.editedAt ? new Date(row.editedAt).toISOString() : '' }]))
}

/** Bu cihazın görmediği ve gönderdiğinden sonra yapılmış bir düzenleme var mı? */
const isOutdated = (others: Others | undefined, { at, base }: Sent) => others !== undefined && others.editRevision > base && others.editedAt > at

/** Malzeme listesi bütün olarak değişir; başka cihazların listeyi son değiştirmesi, tarif başına. */
async function ingredientChangesByOthers({ tx, ownerId, device }: Context, recipeIds: string[]): Promise<Map<string, Others>> {
  if (recipeIds.length === 0) return new Map()
  const [c, i] = [t.recordChanges, t.recipeIngredients]
  const recipe = sql<string>`coalesce(${c.previous}->>'recipeId', ${i.recipeId}::text)`
  const rows = await tx
    .select({ recipe, revision: sql<number>`max(${c.revision})`, at: sql<string>`max(${c.changedAt})` })
    .from(c)
    .leftJoin(i, and(eq(i.id, c.recordId), eq(i.ownerId, c.ownerId)))
    .where(and(eq(c.ownerId, ownerId), eq(c.collection, 'recipeIngredients'), ne(c.device, device), inArray(recipe, recipeIds)))
    .groupBy(recipe)
  return new Map(rows.map((row) => [row.recipe, { revision: row.revision, editRevision: row.revision, editedAt: new Date(row.at).toISOString() }]))
}

async function applyUpserts(context: Context, upserts: Map<Name, Row[]>) {
  const { tx, ownerId, writer, sent, resend } = context
  const ids = [...upserts.values()].flat().map((row) => row.id)
  const latest = await latestChanges(tx, ownerId, ids)
  const others = await changesByOthers(context, ids)

  for (const name of NAMES) {
    const incoming = upserts.get(name)
    if (!incoming) continue
    const existing = await loadRows(tx, ownerId, name, incoming.map((row) => row.id))
    const lists = name === 'recipeIngredients' ? await ingredientChangesByOthers(context, [...new Set(incoming.map((row) => row.recipeId as string))]) : undefined
    const accepted: Row[] = []
    const recreated: string[] = []
    for (const row of incoming) {
      const key = keyOf(name, row.id)
      const own = sent.get(key)!
      const stored = existing.get(row.id)
      const wasDeleted = !stored && latest.get(key)?.deleted === true
      const outdated = !(own.touched && stored) && isOutdated(lists ? lists.get(row.recipeId as string) : others.get(key), own)
      // Parçaları değişen kaydın yalnızca zamanı ilerler; hiçbir zaman geriye gitmez.
      const next = stored ? { ...(own.touched ? stored : row), updatedAt: stored.updatedAt > row.updatedAt ? stored.updatedAt : row.updatedAt } : row
      const erased = wasDeleted && name === 'clients' && !latest.get(key)!.previous
      if (outdated || erased || (wasDeleted && STAYS_DELETED.has(name)) || (stored && sameRecord(name, stored, next))) {
        resend.add(key)
        continue
      }
      if (wasDeleted) recreated.push(row.id)
      accepted.push(next)
    }
    const complete = await withParents(tx, ownerId, writer, name, accepted, resend)
    if (name === 'recipeIngredients') await replaceIngredients(context, complete)
    if (complete.length > 0) await writer.put(name, complete, (row) => sent.get(keyOf(name, row.id))!)
    if (name === 'foods') await restoreIngredients(tx, ownerId, writer, recreated)
  }
}

/** Bağlı olduğu kayıt silinmişse onu geri getirir; getirilemeyen kaydı (ör. silinmiş planın öğünü) eler. */
async function withParents(tx: Tx, ownerId: string, writer: Writer, name: Name, rows: Row[], resend: Set<string>): Promise<Row[]> {
  let out = rows
  const drop = (row: Row) => {
    resend.add(keyOf(name, row.id))
    return false
  }
  for (const [from, field, target] of REFERENCES) {
    if (from !== name || out.length === 0) continue
    const ids = [...new Set(out.map((row) => row[field] as string))]
    const present = await loadRows(tx, ownerId, target, ids)
    const missing = ids.filter((id) => !present.has(id))
    if (missing.length === 0) continue
    if (target === 'planMeals') {
      const moved = await mergedMeals(tx, ownerId, missing)
      out = out.map((row) => ({ ...row, [field]: moved.get(row[field] as string) ?? row[field] })).filter((row) => !missing.includes(row[field] as string) || drop(row))
    } else {
      const revived = PART_OF[name]?.field === field ? new Set<string>() : await revive(tx, ownerId, writer, target, missing)
      out = out.filter((row) => present.has(row[field] as string) || revived.has(row[field] as string) || drop(row))
    }
  }
  if (name === 'mealPlans') {
    const quotasOf = (row: Row) => row.weeklyQuotas as Quota[]
    const ids = [...new Set(out.flatMap((row) => quotasOf(row).map((q) => q.mealTypeId)))]
    const present = await loadRows(tx, ownerId, 'mealTypes', ids)
    const revived = await revive(tx, ownerId, writer, 'mealTypes', ids.filter((id) => !present.has(id)))
    out = out.map((row) => ({ ...row, weeklyQuotas: quotasOf(row).filter((q) => present.has(q.mealTypeId) || revived.has(q.mealTypeId)) }))
  }
  return out
}

/** Silinmiş danışan, besin veya öğün türünü son hâliyle geri getirir. */
async function revive(tx: Tx, ownerId: string, writer: Writer, name: Name, ids: string[]): Promise<Set<string>> {
  const latest = await latestChanges(tx, ownerId, ids)
  const rows = ids.flatMap((id) => {
    const last = latest.get(keyOf(name, id))
    return last?.deleted && last.previous ? [last.previous] : []
  })
  if (rows.length > 0) await writer.put(name, rows, automatic)
  if (name === 'foods') await restoreIngredients(tx, ownerId, writer, rows.map((row) => row.id))
  return new Set(rows.map((row) => row.id))
}

/** Geri gelen tarifin, onunla birlikte silinen malzemeleri. Eksik malzeme tarifin değerlerini yanlış gösterirdi. */
async function restoreIngredients(tx: Tx, ownerId: string, writer: Writer, recipeIds: string[]) {
  if (recipeIds.length === 0) return
  const c = t.recordChanges
  const deletions = await latestChanges(tx, ownerId, recipeIds)
  const rows = await tx
    .select()
    .from(c)
    .where(and(eq(c.ownerId, ownerId), eq(c.collection, 'recipeIngredients'), eq(c.deleted, true), inArray(sql`${c.previous}->>'recipeId'`, recipeIds)))
  const lost = rows.filter((row) => deletions.get(keyOf('foods', String(row.previous?.recipeId)))?.revision === row.revision).map((row) => row.previous as Row)
  if (lost.length === 0) return
  const foods = await loadRows(tx, ownerId, 'foods', lost.map((row) => row.foodId as string))
  const missing = lost.map((row) => row.foodId as string).filter((id) => !foods.has(id))
  const revived = missing.length > 0 ? await revive(tx, ownerId, writer, 'foods', [...new Set(missing)]) : new Set<string>()
  const complete = lost.filter((row) => foods.has(row.foodId as string) || revived.has(row.foodId as string))
  if (complete.length > 0) await writer.put('recipeIngredients', complete, automatic)
}

/** İki cihazın listeleri birleşip değerleri ikiye katlamasın diye başka cihazın eklediği malzemeleri kaldırır. */
async function replaceIngredients(context: Context, incoming: Row[]) {
  const { tx, ownerId, writer, sent } = context
  if (incoming.length === 0) return
  const own = new Set(incoming.map((row) => row.id))
  const sentFor = new Map(incoming.map((row) => [row.recipeId as string, sent.get(keyOf('recipeIngredients', row.id))!]))
  const present = (await childrenOf(tx, ownerId, 'recipeIngredients', 'recipeId', [...sentFor.keys()])).filter((row) => !own.has(row.id))
  const others = await changesByOthers(context, present.map((row) => row.id))
  const replaced = present.filter((row) => (others.get(keyOf('recipeIngredients', row.id))?.revision ?? 0) > sentFor.get(row.recipeId as string)!.base)
  await writer.remove('recipeIngredients', replaced, (row) => sentFor.get(row.recipeId as string)!)
}

/** Birleştirilirken silinen öğünün yerine geçen öğün: aynı plan, gün ve öğün türü. */
async function mergedMeals(tx: Tx, ownerId: string, ids: string[]): Promise<Map<string, string>> {
  const latest = await latestChanges(tx, ownerId, ids)
  const moved = new Map<string, string>()
  for (const id of ids) {
    const old = latest.get(keyOf('planMeals', id))?.previous
    if (!old) continue
    const m = t.planMeals
    const [meal] = await tx
      .select({ id: m.id })
      .from(m)
      .where(and(eq(m.ownerId, ownerId), eq(m.mealPlanId, old.mealPlanId as string), eq(m.dayNumber, old.dayNumber as number), eq(m.mealTypeId, old.mealTypeId as string)))
    if (meal) moved.set(id, meal.id)
  }
  return moved
}

async function applyDeletes(context: Context, deletes: Map<Name, string[]>) {
  const { tx, ownerId, writer, sent, resend } = context
  for (const name of NAMES.toReversed()) {
    const wanted = deletes.get(name)
    if (!wanted) continue
    const rows = await loadRows(tx, ownerId, name, wanted)
    // Birlikte silinecek alt kayıtlar: kayıt → [koleksiyon, satır].
    const parts = new Map([...rows.keys()].map((id) => [id, [] as [Name, Row][]]))
    let level = new Map([...rows.keys()].map((id) => [id, id]))
    for (let parent: Name | undefined = name; parent && level.size > 0; ) {
      const child = NAMES.find((n) => PART_OF[n]?.parent === parent)
      if (!child) break
      const field = PART_OF[child]!.field
      const next = new Map<string, string>()
      for (const row of await childrenOf(tx, ownerId, child, field, [...level.keys()])) {
        const root = level.get(row[field] as string)!
        parts.get(root)!.push([child, row])
        next.set(row.id, root)
      }
      level = next
      parent = child
    }
    const others = await changesByOthers(context, [...rows.keys(), ...[...parts.values()].flat().map(([, row]) => row.id)])
    const lists = name === 'recipeIngredients' ? await ingredientChangesByOthers(context, [...new Set([...rows.values()].map((row) => row.recipeId as string))]) : undefined
    const inUse = await idsInUse(tx, ownerId, name, [...rows.keys()])

    const removable: Row[] = []
    for (const [id, row] of rows) {
      const own = parts.get(id)!
      const change = sent.get(keyOf(name, id))!
      const changedElsewhere = (collection: Name, recordId: string) => (others.get(keyOf(collection, recordId))?.revision ?? 0) > change.base
      if (inUse.has(id) || (lists && isOutdated(lists.get(row.recipeId as string), change)) || changedElsewhere(name, id) || own.some(([collection, part]) => changedElsewhere(collection, part.id))) {
        for (const [collection, part] of own) resend.add(keyOf(collection, part.id))
        resend.add(keyOf(name, id))
      } else {
        removable.push(row)
      }
    }
    for (const child of NAMES.toReversed()) {
      const own = removable.flatMap((row) => parts.get(row.id)!.filter(([collection]) => collection === child).map(([, part]) => ({ part, change: sent.get(keyOf(name, row.id))! })))
      const origins = new Map(own.map(({ part, change }) => [part.id, change]))
      await writer.remove(child, own.map(({ part }) => part), (row) => origins.get(row.id)!)
    }
    await writer.remove(name, removable, (row) => sent.get(keyOf(name, row.id))!)
  }
}

/** Başka kayıtların kullandığı danışan, besin ve öğün türleri. */
async function idsInUse(tx: Tx, ownerId: string, name: Name, ids: string[]): Promise<Set<string>> {
  const used = new Set<string>()
  if (ids.length === 0) return used
  for (const [from, field, target] of REFERENCES) {
    if (target !== name || PART_OF[from]?.field === field) continue
    for (const row of await childrenOf(tx, ownerId, from, field, ids)) used.add(row[field] as string)
  }
  if (name === 'mealTypes') {
    const plans = await tx.select({ quotas: t.mealPlans.weeklyQuotas }).from(t.mealPlans).where(eq(t.mealPlans.ownerId, ownerId))
    for (const { quotas } of plans) for (const quota of quotas) used.add(quota.mealTypeId)
  }
  return used
}

/** İki cihaz aynı güne aynı öğünü eklediyse içerikler önce eklenen öğünde toplanır. */
async function mergeDuplicateMeals(tx: Tx, ownerId: string, writer: Writer) {
  const m = t.planMeals
  const groups = await tx
    .select({ ids: sql<string[]>`array_agg(${m.id}::text order by ${m.createdAt}, ${m.id})` })
    .from(m)
    .where(eq(m.ownerId, ownerId))
    .groupBy(m.mealPlanId, m.dayNumber, m.mealTypeId)
    .having(sql`count(*) > 1`)
  for (const { ids } of groups) {
    const [kept, ...extra] = ids as [string, ...string[]]
    const items = await childrenOf(tx, ownerId, 'planMealItems', 'planMealId', ids)
    let sortOrder = Math.max(-1, ...items.filter((item) => item.planMealId === kept).map((item) => item.sortOrder as number))
    const moved = items
      .filter((item) => item.planMealId !== kept)
      .sort((a, b) => extra.indexOf(a.planMealId as string) - extra.indexOf(b.planMealId as string) || (a.sortOrder as number) - (b.sortOrder as number))
      .map((item) => ({ ...item, planMealId: kept, sortOrder: Math.min(++sortOrder, LIMITS.sortOrder) }))
    if (moved.length > 0) await writer.put('planMealItems', moved, automatic)
    await writer.remove('planMeals', [...(await loadRows(tx, ownerId, 'planMeals', extra)).values()], automatic)
  }
}

/** İki cihaz aynı danışana açık uçlu hedef eklediyse en yenisi açık kalır, öncekiler ondan önce biter. */
async function closeOverlappingGoals(tx: Tx, ownerId: string, writer: Writer) {
  const g = t.clientGoals
  const open = (await tx.select().from(g).where(and(eq(g.ownerId, ownerId), isNull(g.validTo))).orderBy(asc(g.clientId), asc(g.validFrom), asc(g.createdAt), asc(g.id))).map(toRecord)
  const closed = open.flatMap((goal, i) => {
    const next = open[i + 1]
    if (next?.clientId !== goal.clientId) return []
    const from = goal.validFrom as string
    const dayBefore = addDays(next!.validFrom as string, -1)
    return [{ ...goal, validTo: dayBefore < from ? from : dayBefore }]
  })
  if (closed.length > 0) await writer.put('clientGoals', closed, automatic)
}

/** Cihazın görmediği değişiklikler ve reddedilen değişikliklerin sunucudaki hâli. */
async function changesSince(tx: Tx, ownerId: string, cursor: number, revision: number, resend: Set<string>): Promise<SyncResult> {
  const c = t.recordChanges
  const keys = new Set(resend)
  if (cursor > revision) return { revision, reset: true, records: [], removed: [] }
  if (cursor < revision) {
    const rows = await tx
      .select({ collection: c.collection, id: c.recordId, revision: c.revision })
      .from(c)
      .where(and(eq(c.ownerId, ownerId), gt(c.revision, cursor)))
      .orderBy(asc(c.revision))
      .limit(MAX_DELTA + 1)
    // Her sürümün en az bir satırı vardır; ilki yoksa geçmiş bu cihazdan sonra kısaltılmıştır.
    if (rows.length > MAX_DELTA || rows[0]?.revision !== cursor + 1) return { revision, reset: true, records: [], removed: [] }
    for (const row of rows) keys.add(keyOf(row.collection, row.id))
  }
  const result: SyncResult = { revision, reset: false, records: [], removed: [] }
  for (const name of NAMES) {
    const ids = [...keys].filter((key) => key.startsWith(`${name}:`)).map((key) => key.slice(name.length + 1))
    const rows = await loadRows(tx, ownerId, name, ids)
    for (const id of ids) {
      const record = rows.get(id)
      if (record) result.records.push({ collection: name, record })
      else result.removed.push({ collection: name, id })
    }
  }
  return result
}

export type Snapshot = { revision: number; records: SyncResult['records']; next: string | null }

/**
 * Bütün kayıtlar, sayfa sayfa. `after` önceki sayfanın `next` değeridir. Cihaz ilk sayfanın sürümünü
 * esas alır; sayfalar arasında değişenleri ardından `sync` ile alır.
 */
export async function snapshot(db: Db, ownerId: string, after: unknown): Promise<Snapshot> {
  const [start, startId] = typeof after === 'string' ? after.split(':') : [NAMES[0]]
  if (!nameSchema.safeParse(start).success || (startId !== undefined && !idSchema.safeParse(startId).success)) throw new ApiError('validation', 'Geçersiz sayfa.')
  const [account] = await db.select({ revision: t.users.revision }).from(t.users).where(eq(t.users.id, ownerId))
  const records: Snapshot['records'] = []
  let size = 0
  for (const name of NAMES.slice(NAMES.indexOf(start as Name))) {
    const table = tableOf(name)
    const from = name === start && startId !== undefined ? gt(table.id, startId) : undefined
    const rows = await db.select().from(table).where(and(eq(table.ownerId, ownerId), from)).orderBy(asc(table.id)).limit(SNAPSHOT_ROWS - records.length + 1)
    for (const row of rows) {
      const last = records.at(-1)
      if (last && (records.length === SNAPSHOT_ROWS || size > SNAPSHOT_CHARS)) return { revision: account!.revision, records, next: keyOf(last.collection, last.record.id) }
      const record = toRecord(row)
      records.push({ collection: name, record })
      size += JSON.stringify(record).length
    }
  }
  return { revision: account!.revision, records, next: null }
}
