/** 0018: eski hesaplarda karışan öğün sırasının düzeltilmesi. */
import { mealTypeSchema } from '@diyetgo/shared'
import { readFileSync } from 'node:fs'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { db, resetDatabase } from '../test/db'
import { signUp } from '../test/session'
import { migrationsFolder } from './migrations'

beforeEach(resetDatabase)
afterAll(() => db.$client.end())

const migration = readFileSync(`${migrationsFolder}/0018_meal_type_order.sql`, 'utf8')
const OLD: [string, number][] = [['Kahvaltı', 10], ['Ara öğün (sabah)', 20], ['Öğle', 30], ['Ara öğün (ikindi)', 40], ['Akşam', 50]]
const DAY = ['Kahvaltı', 'Ara öğün 1', 'Öğle', 'Ara öğün 2', 'Akşam', 'Gece ara öğünü']

async function account(types: [string, number][]) {
  const { userId } = await signUp()
  await db.$client.query('delete from meal_types where owner_id = $1', [userId])
  for (const [name, order] of types) await db.$client.query('insert into meal_types (owner_id, name, sort_order) values ($1, $2, $3)', [userId, name, order])
  const rows = async (sql: string) => (await db.$client.query(sql, [userId])).rows
  return {
    userId,
    names: async () => (await rows('select name from meal_types where owner_id = $1 and archived_at is null order by sort_order, name')).map((r) => r.name),
    changes: () => rows('select revision, previous from record_changes where owner_id = $1'),
    revision: async () => (await rows('select revision from users where id = $1'))[0].revision,
  }
}

it('yedek aktarılmamış hesaba gece ara öğününü ekler, ara öğünleri adlandırır', async () => {
  const a = await account(OLD)
  await db.$client.query(migration)
  expect(await a.names()).toEqual(DAY)
  const changes = await a.changes()
  expect(changes).toHaveLength(3)
  expect(await a.revision()).toBe(1)
  for (const { revision, previous } of changes) {
    expect(revision).toBe(1)
    if (previous) expect(mealTypeSchema.safeParse(previous).success).toBe(true)
  }
  // İkinci kez çalışırsa bir şey değişmez.
  await db.$client.query(migration)
  expect(await a.revision()).toBe(1)
})

it('yedekle karışan sırayı düzeltir; kullanılan öğünü ve elle verilen sırayı korur', async () => {
  const mixed = await account([...OLD, ['Ara öğün 1', 2], ['Ara öğün 2', 4], ['Gece ara öğünü', 6], ['Spor sonrası', 45]])
  const custom = await account([['Kahvaltı', 1], ['Ara öğün (sabah)', 3], ['Öğle', 2]])
  const client = (await db.$client.query("insert into clients (owner_id, first_name, last_name) values ($1, 'Deniz', 'Kurgu') returning id", [mixed.userId])).rows[0].id
  const plan = (await db.$client.query("insert into meal_plans (owner_id, client_id, title, start_date) values ($1, $2, 'Plan', '2031-05-01') returning id", [mixed.userId, client])).rows[0].id
  await db.$client.query("insert into plan_meals (owner_id, meal_plan_id, day_number, meal_type_id) select $1, $2, 1, id from meal_types where owner_id = $1 and name = 'Ara öğün (ikindi)'", [mixed.userId, plan])
  await db.$client.query(migration)
  expect(await mixed.names()).toEqual(['Kahvaltı', 'Ara öğün 1', 'Öğle', 'Ara öğün 2', 'Ara öğün (ikindi)', 'Spor sonrası', 'Akşam', 'Gece ara öğünü'])
  expect(await custom.names()).toEqual(['Kahvaltı', 'Öğle', 'Ara öğün (sabah)'])
  expect(await custom.changes()).toEqual([])
})
