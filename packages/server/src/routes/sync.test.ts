/** Eşitleme: çevrimdışı çalışma, iki cihazın çakışan değişiklikleri ve hesapların ayrılığı. */
import type { ClientInput, FoodInput } from '@diyetgo/shared'
import { createSeedData, createStarterFoods } from '@diyetgo/shared/seed'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { db, resetDatabase } from '../test/db'
import { closeServer, createDevice } from '../test/device'
import { client, sign, signUp } from '../test/session'

beforeEach(resetDatabase)
afterAll(async () => {
  await closeServer()
  await db.$client.end()
})

const person = (firstName: string): ClientInput => ({ firstName, lastName: 'Deneme', birthDate: null, sex: null, email: null, phone: null, notes: null })
const food = (name: string, recipeYieldG: number | null = null): FoodInput => ({
  name, brand: null, baseUnit: 'g', energyKcal: 100, proteinG: 5, carbsG: 10, fatG: 2, portionLabel: null, portionAmount: null,
  source: null, isSample: false, cookingMethod: null, recipeYieldG,
})
const plan = (clientId: string) => ({ clientId, title: 'Plan', startDate: '2031-05-01', endDate: '2031-05-07', notes: null, kind: 'daily' as const, weeklyQuotas: [] })

/** Aynı hesabın eşitlenmiş iki cihazı. */
async function twoDevices() {
  const account = await signUp()
  const a = await createDevice(account.identity)
  const b = await createDevice(account.identity)
  await a.open()
  await b.open()
  /** İkisi de sırayla eşitlenir; sonunda aynı kayıtları görmelidirler. */
  async function settle(first = a, second = b) {
    a.network.online = b.network.online = true
    for (const device of [first, second, first]) {
      await device.sync.now()
      expect(device.sync.status()).toEqual({ state: 'idle', pending: 0, message: null })
    }
    expect(await a.contents()).toEqual(await b.contents())
  }
  return { account, a, b, settle }
}
const later = () => new Promise((resolve) => setTimeout(resolve, 5))

describe('çevrimdışı çalışma', () => {
  it('internetsiz yapılan değişiklikler sayfa kapansa da durur, bağlantı gelince gönderilir', async () => {
    const { identity } = await signUp()
    const first = await createDevice(identity)
    await first.open()
    first.network.online = false
    const created = await first.repos.clients.create(person('Çevrimdışı'))
    await first.repos.measurements.create({ clientId: created.id, measuredOn: '2031-05-01', weightKg: 70, heightCm: 170, waistCm: null, hipCm: null, thighCm: null, bodyFatPct: null, notes: null })
    await first.sync.now()
    expect(first.sync.status()).toMatchObject({ state: 'offline', pending: 2 })

    const reopened = await createDevice(identity, { indexedDB: first.indexedDB })
    reopened.network.online = false
    expect((await reopened.open()).name).toBe('Test Diyetisyen')
    expect(await reopened.repos.clients.list()).toEqual([created])
    reopened.network.online = true
    await reopened.sync.now()
    expect(reopened.sync.status()).toMatchObject({ state: 'idle', pending: 0 })

    const other = await createDevice(identity)
    await other.open()
    expect(await other.contents()).toEqual(await reopened.contents())
    expect((await other.repos.clients.list()).map((c) => c.firstName)).toEqual(['Çevrimdışı'])
  })

  it('yanıt yolda kaybolursa değişiklik yeniden gönderilir ve iki kez işlenmez', async () => {
    const { a, settle } = await twoDevices()
    a.network.loseResponses = true
    const c = await a.repos.clients.create(person('Bir'))
    await a.sync.now()
    expect(a.sync.status()).toMatchObject({ state: 'offline', pending: 1 })
    await a.repos.clients.update(c.id, person('İki'))
    a.network.loseResponses = false
    await settle()
    expect((await a.repos.clients.list()).map((x) => x.firstName)).toEqual(['İki'])
  })

  it('birkaç istekte gidebilen ve tek seferde alınamayacak kadar çok değişikliği de eşitler', async () => {
    const { a, b, settle } = await twoDevices()
    a.network.online = false
    for (let i = 0; i < 2100; i++) await a.repos.clients.create(person(`Kişi ${i}`))
    a.network.online = true
    await a.sync.now()
    expect(a.sync.status()).toMatchObject({ state: 'idle', pending: 0 })
    b.network.online = false
    await b.repos.clients.create(person('Öbür cihaz'))
    await settle(b, a)
    expect(await b.repos.clients.list()).toHaveLength(2101)
  }, 60_000)

  it('cihaz çok geride kaldıysa ve geçmiş kısaltıldıysa bütün kayıtları yeniden alır', async () => {
    const { a, b, settle } = await twoDevices()
    const c = await a.repos.clients.create(person('Silinecek'))
    await settle()
    b.network.online = false
    await a.repos.clients.remove(c.id)
    await a.sync.now()
    await db.$client.query('delete from record_changes')
    await a.repos.clients.create(person('Yeni'))
    await settle(a, b)
    expect((await b.repos.clients.list()).map((x) => x.firstName)).toEqual(['Yeni'])
  })
})

describe('iki cihazda çakışma', () => {
  it('sonra yapılan değişiklik geçerlidir, önce hangisinin gönderildiği önemsizdir; eskisi geçmişte kalır', async () => {
    const { a, b, settle } = await twoDevices()
    const c = await a.repos.clients.create(person('İlk'))
    await settle()
    a.network.online = b.network.online = false
    await a.repos.clients.update(c.id, person('Önceki'))
    await later()
    await b.repos.clients.update(c.id, person('Sonraki'))
    await settle(b, a)
    expect((await a.repos.clients.get(c.id)).firstName).toBe('Sonraki')

    a.network.online = b.network.online = false
    await a.repos.clients.update(c.id, person('Üçüncü'))
    await later()
    await b.repos.clients.update(c.id, person('Dördüncü'))
    await settle(a, b)
    expect((await a.repos.clients.get(c.id)).firstName).toBe('Dördüncü')
    const history = await db.$client.query(`select previous->>'firstName' as name from record_changes where record_id = $1 order by revision`, [c.id])
    expect(history.rows.map((r) => r.name)).toEqual([null, 'İlk', 'Sonraki', 'Üçüncü'])
  })

  it('saati yanlış cihazın eski değişikliği yenisini ezmez', async () => {
    const account = await signUp()
    const a = await createDevice(account.identity)
    const b = await createDevice(account.identity, { now: () => new Date(Date.now() + 3 * 3600_000) })
    await a.open()
    await b.open()
    const c = await a.repos.clients.create(person('İlk'))
    await a.sync.now()
    await b.sync.now()
    b.network.online = false
    await b.repos.clients.update(c.id, person('Saati ileri, önce'))
    await new Promise((resolve) => setTimeout(resolve, 300))
    await a.repos.clients.update(c.id, person('Sonra'))
    await a.sync.now()
    b.network.online = true
    await b.sync.now()
    expect((await b.repos.clients.get(c.id)).firstName).toBe('Sonra')
  })

  it('başka cihazda yeni kaydı olan danışan silinmez; silinmişse geri gelir', async () => {
    for (const deletedFirst of [false, true]) {
      const { a, b, settle } = await twoDevices()
      const c = await a.repos.clients.create(person('Korunan'))
      await settle()
      a.network.online = b.network.online = false
      await a.repos.clients.remove(c.id)
      await b.repos.recommendations.create({ clientId: c.id, givenOn: '2031-05-01', text: 'Su için' })
      await (deletedFirst ? settle(a, b) : settle(b, a))
      expect((await a.repos.clients.list()).map((x) => x.firstName)).toEqual(['Korunan'])
      expect(await a.repos.recommendations.listByClient(c.id)).toHaveLength(1)
    }
  })

  it('başka cihazda değişen plan silinmez; silinmiş plandan yarım plan kalmaz', async () => {
    for (const deletedFirst of [false, true]) {
      const { a, b, settle } = await twoDevices()
      const c = await a.repos.clients.create(person('Planlı'))
      const p = await a.repos.mealPlans.create(plan(c.id))
      const [type] = await a.repos.mealTypes.list()
      const f = await a.repos.foods.create(food('Elma'))
      const meal = await a.repos.mealPlans.addMeal({ mealPlanId: p.id, dayNumber: 1, mealTypeId: type!.id, time: '08:30', notes: null })
      await a.repos.mealPlans.addItem({ planMealId: meal.id, foodId: f.id, quantity: 100, sortOrder: 0, notes: null })
      await settle()
      a.network.online = b.network.online = false
      await a.repos.mealPlans.remove(p.id)
      await b.repos.mealPlans.addItem({ planMealId: meal.id, foodId: f.id, quantity: 50, sortOrder: 1, notes: null })
      await (deletedFirst ? settle(a, b) : settle(b, a))
      const plans = (await b.contents()).plans
      if (deletedFirst) expect(plans).toEqual([])
      else expect(plans.map((x) => x.items.length)).toEqual([2])
    }
  })

  it('iki cihaz aynı öğünü eklerse içerikler tek öğünde toplanır, sonraki eklemeler de kaybolmaz', async () => {
    const { a, b, settle } = await twoDevices()
    const c = await a.repos.clients.create(person('Planlı'))
    const p = await a.repos.mealPlans.create(plan(c.id))
    const [type] = await a.repos.mealTypes.list()
    const f = await a.repos.foods.create(food('Elma'))
    await settle()
    a.network.online = b.network.online = false
    const meals = []
    for (const { repos } of [a, b]) {
      const meal = await repos.mealPlans.addMeal({ mealPlanId: p.id, dayNumber: 1, mealTypeId: type!.id, time: null, notes: null })
      await repos.mealPlans.addItem({ planMealId: meal.id, foodId: f.id, quantity: 100, sortOrder: 0, notes: null })
      meals.push(meal)
      await later()
    }
    await settle()
    const [merged] = (await a.contents()).plans
    expect(merged!.meals.map((m) => m.id)).toEqual([meals[0]!.id])
    expect(merged!.items.map((i) => i.sortOrder).sort()).toEqual([0, 1])
  })

  it('öğün silinip aynı yere yenisi eklenince eskisinin içeriği geri gelmez', async () => {
    const { a, settle } = await twoDevices()
    const c = await a.repos.clients.create(person('Planlı'))
    const p = await a.repos.mealPlans.create(plan(c.id))
    const [type] = await a.repos.mealTypes.list()
    const f = await a.repos.foods.create(food('Elma'))
    const slot = { mealPlanId: p.id, dayNumber: 1, mealTypeId: type!.id, time: null, notes: null }
    const old = await a.repos.mealPlans.addMeal(slot)
    await a.repos.mealPlans.addItem({ planMealId: old.id, foodId: f.id, quantity: 100, sortOrder: 0, notes: null })
    await settle()
    await a.repos.mealPlans.removeMeal(old.id)
    const fresh = await a.repos.mealPlans.addMeal(slot)
    await settle()
    const [result] = (await a.contents()).plans
    expect(result!.meals.map((m) => m.id)).toEqual([fresh.id])
    expect(result!.items).toEqual([])
  })

  it('iki cihazda değişen tarifin malzemeleri birleşip katlanmaz', async () => {
    for (const order of ['ab', 'ba']) {
      const { a, b, settle } = await twoDevices()
      const [x, y] = [await a.repos.foods.create(food('Un')), await a.repos.foods.create(food('Süt'))]
      const recipe = await a.repos.foods.create(food('Krep', 500))
      await a.repos.foods.setIngredients(recipe.id, [{ foodId: x.id, quantity: 100 }])
      await settle()
      a.network.online = b.network.online = false
      await a.repos.foods.setIngredients(recipe.id, [{ foodId: x.id, quantity: 200 }])
      await later()
      await b.repos.foods.setIngredients(recipe.id, [{ foodId: x.id, quantity: 300 }, { foodId: y.id, quantity: 50 }])
      await (order === 'ab' ? settle(a, b) : settle(b, a))
      expect((await a.repos.foods.listIngredients()).map((i) => i.quantity)).toEqual([300, 50])
    }
  })

  it('silinen tarif başka cihazda plana eklendiyse malzemeleriyle geri gelir', async () => {
    const { a, b, settle } = await twoDevices()
    const c = await a.repos.clients.create(person('Planlı'))
    const p = await a.repos.mealPlans.create(plan(c.id))
    const [type] = await a.repos.mealTypes.list()
    const flour = await a.repos.foods.create(food('Un'))
    const recipe = await a.repos.foods.create(food('Krep', 500))
    await a.repos.foods.setIngredients(recipe.id, [{ foodId: flour.id, quantity: 100 }])
    await settle()
    a.network.online = b.network.online = false
    await a.repos.foods.remove(recipe.id)
    await a.repos.foods.remove(flour.id)
    const meal = await b.repos.mealPlans.addMeal({ mealPlanId: p.id, dayNumber: 1, mealTypeId: type!.id, time: null, notes: null })
    await b.repos.mealPlans.addItem({ planMealId: meal.id, foodId: recipe.id, quantity: 100, sortOrder: 0, notes: null })
    await settle(a, b)
    // Testin eklediği besinlerin kaynağı boştur; hazır listedekilerin hepsinde vardır.
    expect((await a.repos.foods.list()).filter((f) => f.source === null).map((f) => f.name).sort()).toEqual(['Krep', 'Un'])
    expect(await a.repos.foods.listIngredients()).toHaveLength(1)
  })

  it('iki cihaz aynı danışana hedef eklerse yalnızca yenisi açık kalır', async () => {
    const { a, b, settle } = await twoDevices()
    const c = await a.repos.clients.create(person('Hedefli'))
    await settle()
    a.network.online = b.network.online = false
    const goal = (validFrom: string) => ({ clientId: c.id, validFrom, validTo: null, energyKcal: 2000, proteinG: 100, carbsG: 200, fatG: 70, method: 'manual' as const, activityFactor: null, notes: null })
    await a.repos.goals.create(goal('2031-05-10'))
    await b.repos.goals.create(goal('2031-05-01'))
    await settle()
    expect((await a.repos.goals.listByClient(c.id)).map((g) => [g.validFrom, g.validTo])).toEqual([['2031-05-10', null], ['2031-05-01', '2031-05-09']])
  })
})

describe('iki cihazda çakışma: parçalar, sıra ve sunucunun düzeltmeleri', () => {
  /** Eşitlenmiş bir tarif: 100 g un. */
  async function recipeOnTwoDevices() {
    const devices = await twoDevices()
    const { a, settle } = devices
    const flour = await a.repos.foods.create(food('Un'))
    const recipe = await a.repos.foods.create(food('Krep', 500))
    await a.repos.foods.setIngredients(recipe.id, [{ foodId: flour.id, quantity: 100 }])
    await settle()
    a.network.online = devices.b.network.online = false
    return { ...devices, flour, recipe }
  }

  it('tarif başka cihazda arşivlenirse değişen malzemeler kaybolmaz', async () => {
    for (const archivedFirst of [true, false]) {
      const { a, b, settle, flour, recipe } = await recipeOnTwoDevices()
      await a.repos.foods.setIngredients(recipe.id, [{ foodId: flour.id, quantity: 200 }])
      await later()
      await b.repos.foods.setArchived(recipe.id, true)
      await (archivedFirst ? settle(b, a) : settle(a, b))
      expect((await a.repos.foods.listIngredients()).map((i) => i.quantity)).toEqual([200])
      expect((await a.repos.foods.get(recipe.id)).archivedAt).not.toBeNull()
    }
  })

  it('malzeme değiştirmek, tarifin başka cihazda değişen adını geri almaz', async () => {
    const { a, b, settle, flour, recipe } = await recipeOnTwoDevices()
    await b.repos.foods.update(recipe.id, food('Yeni krep', 500))
    await later()
    await a.repos.foods.setIngredients(recipe.id, [{ foodId: flour.id, quantity: 200 }])
    await settle(b, a)
    expect((await a.repos.foods.get(recipe.id)).name).toBe('Yeni krep')
    expect((await a.repos.foods.listIngredients()).map((i) => i.quantity)).toEqual([200])
  })

  it('plana öğün eklemek, başka cihazda değişen başlığı geri almaz', async () => {
    for (const editedFirst of [true, false]) {
      const { a, b, settle } = await twoDevices()
      const c = await a.repos.clients.create(person('Planlı'))
      const p = await a.repos.mealPlans.create(plan(c.id))
      const [type] = await a.repos.mealTypes.list()
      await settle()
      a.network.online = b.network.online = false
      await b.repos.mealPlans.update(p.id, { ...plan(c.id), title: 'Yeni başlık' })
      await later()
      await a.repos.mealPlans.addMeal({ mealPlanId: p.id, dayNumber: 1, mealTypeId: type!.id, time: null, notes: null })
      await (editedFirst ? settle(b, a) : settle(a, b))
      const [result] = (await a.contents()).plans
      expect(result!.plan.title).toBe('Yeni başlık')
      expect(result!.meals).toHaveLength(1)
    }
  })

  it('birkaç parçada gönderilen değişikliklerde de sonra yapılan geçerlidir ve silme denetlenir', async () => {
    const { a, b, settle } = await twoDevices()
    const c = await a.repos.clients.create(person('Planlı'))
    const p = await a.repos.mealPlans.create(plan(c.id))
    const [type] = await a.repos.mealTypes.list()
    const note = await a.repos.recommendations.create({ clientId: c.id, givenOn: '2031-05-01', text: 'İlk' })
    await settle()
    a.network.online = b.network.online = false
    await a.repos.recommendations.update(note.id, { clientId: c.id, givenOn: '2031-05-01', text: 'Önceki' })
    await a.repos.mealPlans.remove(p.id)
    for (let i = 0; i < 450; i++) await a.repos.clients.create(person(`Kişi ${i}`))
    await later()
    await b.repos.recommendations.update(note.id, { clientId: c.id, givenOn: '2031-05-01', text: 'Sonraki' })
    await b.repos.mealPlans.addMeal({ mealPlanId: p.id, dayNumber: 1, mealTypeId: type!.id, time: null, notes: null })
    await settle(b, a)
    expect((await a.repos.recommendations.listByClient(c.id)).map((r) => r.text)).toEqual(['Sonraki'])
    expect((await a.repos.mealPlans.list()).map((x) => x.id)).toEqual([p.id])
  }, 30_000)

  it('yanıtı kaybolan kayıt ardından silinirse geri gelmez', async () => {
    const { a, settle } = await twoDevices()
    a.network.loseResponses = true
    const c = await a.repos.clients.create(person('Silinecek'))
    await a.sync.now()
    await a.repos.clients.remove(c.id)
    a.network.loseResponses = false
    await settle()
    expect(await a.repos.clients.list()).toEqual([])
  })

  it('sunucunun kapattığı hedef, başka cihazda daha önce yapılan düzeltmeyi yenmez', async () => {
    const { account, a, b, settle } = await twoDevices()
    const goal = (clientId: string, validFrom: string, energyKcal: number) => ({ clientId, validFrom, validTo: null, energyKcal, proteinG: 100, carbsG: 200, fatG: 70, method: 'manual' as const, activityFactor: null, notes: null })
    const c = await a.repos.clients.create(person('Hedefli'))
    await settle()
    const third = await createDevice(account.identity)
    await third.open()
    third.network.online = false
    const { goal: first } = await a.repos.goals.create(goal(c.id, '2031-05-01', 2000))
    await settle()
    b.network.online = false
    await b.repos.goals.update(first.id, goal(c.id, '2031-05-01', 1800))
    await later()
    // İlk hedefi görmemiş cihaz yenisini ekler; ilkini sunucu kapatır.
    await third.repos.goals.create(goal(c.id, '2031-06-01', 2200))
    third.network.online = true
    await third.sync.now()
    await settle(b, a)
    expect((await a.repos.goals.listByClient(c.id)).map((g) => [g.validFrom, g.validTo, g.energyKcal])).toEqual([['2031-06-01', null, 2200], ['2031-05-01', '2031-05-31', 1800]])
  })
})

describe('hesaplar', () => {
  it('tarayıcıda başka biri giriş yaptıysa silme ve yedek aktarma onun hesabına uygulanmaz', async () => {
    const [ayse, can] = [await signUp('Ayşe'), await signUp('Can')]
    const own = await createDevice(can.identity)
    await own.open()
    await own.repos.clients.create(person('Can’ın danışanı'))
    await own.sync.now()

    for (const run of [
      (d: Awaited<ReturnType<typeof createDevice>>) => d.repos.account!.remove(),
      (d: Awaited<ReturnType<typeof createDevice>>) => d.repos.account!.importBackup(JSON.stringify({ version: 7, seededAt: '2031-05-01T09:00:00.000Z', data: createSeedData('2031-05-01') })),
    ]) {
      const device = await createDevice(ayse.identity)
      await device.open()
      device.network.identity = can.identity
      await expect(run(device)).rejects.toMatchObject({ code: 'conflict' })
      expect(device.events).toEqual(['reload'])
    }
    await client(can.identity).get('/api/sync/snapshot').expect(409)
    await own.sync.now()
    expect((await own.repos.clients.list()).map((c) => c.firstName)).toEqual(['Can’ın danışanı'])
  })

  it('kimliksiz istek hiçbir uca erişemez; sağlık kontrolü açıktır', async () => {
    const urls = ['/api/me', '/api/sync/snapshot']
    for (const url of urls) {
      await client().get(url).expect(403)
      await client(await sign(null)).get(url).expect(401)
    }
    await client(await sign(null)).post('/api/sync').send({}).expect(401)
    await client(await sign(null)).post('/api/import').send({}).expect(401)
    await client(await sign(null)).delete('/api/account').expect(401)
    await client().get('/api/health').expect(200)
  })

  it('bozuk, süresi geçmiş veya başka yere verilmiş kimlik kabul edilmez', async () => {
    const { user, identity } = await signUp()
    await client(identity).get('/api/me').expect(200)
    const bad = [identity.slice(0, -3), await sign(user, { secret: 'x'.repeat(40) }), await sign(user, { issuer: 'auth' }), await sign(user, { audience: 'web' }), await sign(user, { age: 120 })]
    for (const token of bad) await client(token).get('/api/me').expect(403)
  })

  /** Başka bir diyetisyenin danışanı ve ona saldıran ikinci hesap. */
  async function victimAndAttacker() {
    const victim = await signUp('Kurban')
    const device = await createDevice(victim.identity)
    await device.open()
    const secret = await device.repos.clients.create(person('Gizli'))
    await device.sync.now()
    const attacker = await signUp('Saldırgan')
    const push = (changes: { collection: string; id: string; record: unknown }[], accountId = attacker.userId) =>
      client(attacker.identity, accountId).post('/api/sync').send({ device: randomUUID(), cursor: 0, sentAt: new Date().toISOString(), complete: true, changes: changes.map((c) => ({ ...c, changedAt: new Date().toISOString(), base: 0, touched: false })) })
    const stillThere = async () => {
      await device.sync.now()
      expect((await device.repos.clients.list()).map((c) => c.firstName)).toEqual(['Gizli'])
    }
    return { victim, device, secret, attacker, push, stillThere }
  }

  it('başka diyetisyenin kaydı görülemez, değiştirilemez, silinemez ve ona kayıt bağlanamaz', async () => {
    const { victim, secret, attacker, push, stillThere } = await victimAndAttacker()
    expect(JSON.stringify((await attacker.http.get('/api/sync/snapshot').expect(200)).body)).not.toContain('Gizli')
    expect(JSON.stringify((await push([]).expect(200)).body)).not.toContain('Gizli')

    await push([{ collection: 'clients', id: secret.id, record: { ...secret, firstName: 'Ele geçirildi' } }]).expect(400)
    expect((await push([{ collection: 'clients', id: secret.id, record: null }]).expect(200)).body.records).toEqual([])
    const stamps = { createdAt: secret.createdAt, updatedAt: secret.updatedAt }
    const measurement = { id: randomUUID(), clientId: secret.id, measuredOn: '2031-05-01', weightKg: 70, heightCm: null, waistCm: null, hipCm: null, thighCm: null, bodyFatPct: null, notes: null, ...stamps }
    const answer = (await push([{ collection: 'measurements', id: measurement.id, record: measurement }]).expect(200)).body
    expect(answer.removed).toEqual([{ collection: 'measurements', id: measurement.id }])
    expect(JSON.stringify(answer)).not.toContain('Gizli')
    // Cihazdaki kopya başka hesabınsa hiçbir şey yazılmaz.
    await push([{ collection: 'clients', id: randomUUID(), record: null }], victim.userId).expect(409)
    await stillThere()
  })

  it('silinmiş kaydın geçmişi başka hesaba dönmez', async () => {
    const { device, secret, push } = await victimAndAttacker()
    await device.repos.clients.remove(secret.id)
    await device.sync.now()
    const stamps = { createdAt: secret.createdAt, updatedAt: secret.updatedAt }
    const record = { id: randomUUID(), clientId: secret.id, givenOn: '2031-05-01', text: 'x', ...stamps }
    expect(JSON.stringify((await push([{ collection: 'clientRecommendations', id: record.id, record }]).expect(200)).body)).not.toContain('Gizli')
  })

  it('geçersiz değişiklik topluca reddedilir', async () => {
    const { push, attacker, secret } = await victimAndAttacker()
    const id = randomUUID()
    const valid = { ...secret, id }
    const bad: Parameters<typeof push>[0][] = [
      [{ collection: 'users', id, record: null }],
      [{ collection: 'clients', id, record: { ...valid, firstName: '' } }],
      [{ collection: 'clients', id, record: { ...valid, id: randomUUID() } }],
      [{ collection: 'clients', id, record: valid }, { collection: 'clients', id, record: null }],
      Array.from({ length: 501 }, () => ({ collection: 'clients', id: randomUUID(), record: null })),
    ]
    for (const changes of bad) expect((await push(changes).expect(400)).body.error.code).toBe('validation')
    await attacker.http.get('/api/sync/snapshot').query({ after: 'users:1' }).expect(400)
    // Sahip dışarıdan verilemez.
    await push([{ collection: 'clients', id, record: { ...valid, ownerId: randomUUID() } }]).expect(200)
    expect((await db.$client.query('select owner_id from clients where id = $1', [id])).rows).toEqual([{ owner_id: attacker.userId }])
  })

  it('cihazda başka biri giriş yaptıysa bekleyen değişiklikler onun hesabına gitmez', async () => {
    const [ayse, can] = [await signUp('Ayşe'), await signUp('Can')]
    const device = await createDevice(ayse.identity)
    await device.open()
    device.network.online = false
    await device.repos.clients.create(person('Ayşe’nin danışanı'))
    device.network.online = true
    device.network.identity = can.identity
    await device.sync.now()
    expect(device.events).toEqual(['reload'])

    const asCan = await createDevice(can.identity, { indexedDB: device.indexedDB })
    expect((await asCan.open()).name).toBe('Can')
    expect(await asCan.repos.clients.list()).toEqual([])
    const asAyse = await createDevice(ayse.identity, { indexedDB: device.indexedDB })
    await asAyse.open()
    await asAyse.sync.now()
    expect((await asAyse.repos.clients.list()).map((c) => c.firstName)).toEqual(['Ayşe’nin danışanı'])
  })

  it('çıkışta cihazda kayıt kalmaz; internetsiz yeniden açılamaz', async () => {
    const { identity } = await signUp()
    const device = await createDevice(identity)
    await device.open()
    await device.repos.clients.create(person('Kişi'))
    await device.sync.now()
    await device.repos.account!.forgetDevice()
    const next = await createDevice(identity, { indexedDB: device.indexedDB })
    next.network.online = false
    await expect(next.open()).rejects.toMatchObject({ code: 'offline' })
  })

  it('oturum kapanınca değişiklikler cihazda bekler', async () => {
    const { identity } = await signUp()
    const device = await createDevice(identity)
    await device.open()
    device.network.identity = await sign(null)
    await device.repos.clients.create(person('Bekleyen'))
    await device.sync.now()
    expect(device.sync.status()).toMatchObject({ state: 'signed_out', pending: 1 })
    device.network.identity = identity
    await device.sync.now()
    expect(device.sync.status()).toMatchObject({ state: 'idle', pending: 0 })
  })

  it('verileri silmek geçmişi de siler ve yalnızca o hesabı etkiler', async () => {
    const { device, attacker } = await victimAndAttacker()
    const other = await createDevice(attacker.identity)
    await other.open()
    await other.repos.clients.create(person('Kalan'))
    await other.sync.now()
    await device.repos.account!.remove()
    const left = await db.$client.query('select (select count(*)::int from clients) as clients, (select count(distinct owner_id)::int from record_changes) as histories')
    expect(left.rows[0]).toEqual({ clients: 1, histories: 1 })
  })

  it('yedek aktarımı cihaza da gelir', async () => {
    const { a, b, settle } = await twoDevices()
    const seed = createSeedData('2031-05-01')
    const result = await a.repos.account!.importBackup(JSON.stringify({ version: 7, seededAt: '2031-05-01T09:00:00.000Z', data: seed }))
    // Hazır besinler ve aynı adlı üç öğün türü (Kahvaltı, Öğle, Akşam) hesapta zaten vardır.
    const total = Object.values(seed).reduce((sum, records) => sum + records.length, 0)
    const existing = createStarterFoods('2031-05-01').length + 3
    expect(result).toEqual({ added: total - existing, existing })
    await settle()
    expect(await b.repos.clients.list({ includeArchived: true })).toHaveLength(seed.clients.length)
  })
})
