import { dayTotals, mealTotals, optionPlanSummary, type Food } from '@diyetgo/shared'
import { fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { formatNumber } from '../../lib/format'
import { fixDate, renderApp, SEED_IDS } from '../../test-utils'

fixDate()

const PLAN_ID = '00000005-0000-4000-8000-000000000001' // Deniz: 2026-03-03 – 2026-03-30 (28 gün)
const meal = (name: string) => screen.getByRole('region', { name })
const mealTotalText = (name: string) => within(meal(name)).getByTestId('meal-totals').textContent
const itemRow = (mealName: string, food: string) => within(meal(mealName)).getByText(food).closest('li')!

async function totals(repositories: ReturnType<typeof renderApp>['repositories'], planId = PLAN_ID) {
  const { meals, items } = await repositories.mealPlans.get(planId)
  const foods = new Map<string, Food>((await repositories.foods.list({ includeArchived: true })).map((f) => [f.id, f]))
  const types = await repositories.mealTypes.list({ includeArchived: true })
  const mealId = (day: number, type: string) => meals.find((m) => m.dayNumber === day && m.mealTypeId === types.find((t) => t.name === type)!.id)!.id
  return {
    day: (n: number) => dayTotals(n, meals, items, foods),
    meal: (day: number, type: string) => mealTotals(mealId(day, type), items, foods),
  }
}

async function openPlan(path = `/plans/${PLAN_ID}`) {
  const view = renderApp(path)
  await screen.findByRole('heading', { name: 'Dengeli beslenme planı (örnek)' })
  return view
}

describe('Plan görüntüleme', () => {
  it('günün öğünlerini sırayla ve shared hesaplamasıyla aynı toplamlarla gösterir', async () => {
    const { repositories } = await openPlan()
    const regions = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))
    expect(regions).toEqual(['Kahvaltı', 'Öğle', 'Akşam'])

    const t = await totals(repositories)
    expect(mealTotalText('Kahvaltı')).toContain(`${formatNumber(t.meal(1, 'Kahvaltı').energyKcal, 0)} kcal`)
    const dayCard = screen.getByRole('heading', { name: '1. gün toplamı' }).closest('section')!
    expect(within(dayCard).getByText(formatNumber(t.day(1).energyKcal, 0))).toBeDefined()
    expect(within(dayCard).getByText(/Hedef 1\.750 kcal/)).toBeDefined()
    expect(within(dayCard).getByText('3 Mart 2026 Salı')).toBeDefined()
  })

  it('günler arasında geçiş yapar; boş günde boş durum gösterir', async () => {
    const { user } = await openPlan()
    expect(screen.getAllByRole('button', { name: /\. gün/ })).toHaveLength(28)
    await user.click(screen.getByRole('button', { name: /^2\. gün/ }))
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Kahvaltı', 'Ara öğün 2', 'Akşam'])
    await user.click(screen.getByRole('button', { name: /^3\. gün/ }))
    expect(await screen.findByText('Bu gün için öğün yok')).toBeDefined()
  })

  it('bulunamayan plan için boş durum gösterir', async () => {
    renderApp('/plans/00000000-0000-4000-8000-0000000000ff')
    expect(await screen.findByText('Plan bulunamadı')).toBeDefined()
  })
})

describe('Öğün içerikleri', () => {
  it('besin ekler (g ve porsiyonla); toplamlar güncellenir ve yeniden açılışta korunur', async () => {
    const { user, repositories, storage, unmount } = await openPlan()
    const before = (await totals(repositories)).meal(1, 'Akşam').energyKcal

    await user.click(within(meal('Akşam')).getByRole('button', { name: 'Besin ekle' }))
    let form = within(meal('Akşam')).getByRole('form', { name: 'Öğüne besin ekle' })
    await user.click(within(form).getByRole('button', { name: 'Ekle' }))
    expect(await within(form).findByText('Bir besin seçin')).toBeDefined()
    await user.selectOptions(within(form).getByLabelText(/^Besin \*$/), 'Elma')
    await user.type(within(form).getByLabelText(/^Miktar/), '0')
    await user.click(within(form).getByRole('button', { name: 'Ekle' }))
    expect(await within(form).findByText('0 değerinden büyük olmalı')).toBeDefined()
    await user.clear(within(form).getByLabelText(/^Miktar/))
    await user.type(within(form).getByLabelText(/^Miktar/), '150')
    await user.click(within(form).getByRole('button', { name: 'Ekle' }))
    expect(await screen.findByText('Elma öğüne eklendi.')).toBeDefined()
    // Elma 52 kcal/100 g × 150 g = 78 kcal
    expect((await totals(repositories)).meal(1, 'Akşam').energyKcal).toBeCloseTo(before + 78, 10)
    expect(mealTotalText('Akşam')).toContain(`${formatNumber(before + 78, 0)} kcal`)

    // Porsiyonla: 2 × "1 adet" (50 g) yumurta = 100 g.
    await user.click(within(meal('Akşam')).getByRole('button', { name: 'Besin ekle' }))
    form = within(meal('Akşam')).getByRole('form', { name: 'Öğüne besin ekle' })
    await user.selectOptions(within(form).getByLabelText(/^Besin \*$/), 'Yumurta')
    await user.selectOptions(within(form).getByLabelText('Birim'), 'portion')
    await user.type(within(form).getByLabelText(/^Miktar/), '2')
    await user.click(within(form).getByRole('button', { name: 'Ekle' }))
    expect(await screen.findByText('Yumurta öğüne eklendi.')).toBeDefined()
    expect((within(itemRow('Akşam', 'Yumurta')).getByRole('textbox') as HTMLInputElement).value).toBe('100')

    unmount()
    renderApp(`/plans/${PLAN_ID}`, storage)
    await screen.findByRole('region', { name: 'Akşam' })
    expect(within(meal('Akşam')).getByText('Elma')).toBeDefined()
  })

  it('miktarı yerinde günceller ve geçersiz değeri reddeder; besini öğünden çıkarır', async () => {
    const { user, repositories } = await openPlan()
    const milk = within(itemRow('Kahvaltı', 'Süt (yarım yağlı)')).getByRole('textbox')
    await user.clear(milk)
    await user.type(milk, '-5')
    await user.tab()
    expect(await within(meal('Kahvaltı')).findByText('0 değerinden büyük olmalı')).toBeDefined()

    const milkAgain = within(itemRow('Kahvaltı', 'Süt (yarım yağlı)')).getByRole('textbox')
    await user.clear(milkAgain)
    await user.type(milkAgain, '250{Enter}')
    expect(await screen.findByText('Miktar güncellendi.')).toBeDefined()
    const { items } = await repositories.mealPlans.get(PLAN_ID)
    expect(items.some((i) => i.quantity === 250)).toBe(true)

    await user.click(within(meal('Kahvaltı')).getByRole('button', { name: 'Muz öğünden çıkar' }))
    expect(await screen.findByText('Muz öğünden çıkarıldı.')).toBeDefined()
    expect(within(meal('Kahvaltı')).queryByText('Muz')).toBeNull()
  })

  it('arşivlenmiş besin mevcut içerikte etiketle görünür ama yeni içerik olarak seçilemez', async () => {
    const { user, repositories } = await openPlan()
    const banana = (await repositories.foods.list()).find((f) => f.name === 'Muz')!
    await repositories.foods.setArchived(banana.id, true)
    expect(await within(itemRow('Kahvaltı', 'Muz')).findByText('Arşivde')).toBeDefined()
    await user.click(within(meal('Kahvaltı')).getByRole('button', { name: 'Besin ekle' }))
    const select = within(meal('Kahvaltı')).getByLabelText(/^Besin \*$/)
    expect(within(select).queryByRole('option', { name: 'Muz' })).toBeNull()
  })
})

describe('Öğünler', () => {
  it('boş güne öğün ekler; kullanılan öğün türleri seçeneklerde yer almaz', async () => {
    const { user } = await openPlan(`/plans/${PLAN_ID}?day=3`)
    await user.click(screen.getAllByRole('button', { name: 'Öğün ekle' })[0]!)
    let dialog = await screen.findByRole('dialog', { name: '3. güne öğün ekle' })
    await user.click(within(dialog).getByRole('button', { name: 'Öğün ekle' }))
    expect(await screen.findByText('Öğün eklendi.')).toBeDefined()
    expect(within(meal('Kahvaltı')).getByText('Bu öğünde henüz besin yok.')).toBeDefined()

    await user.click(screen.getByRole('button', { name: 'Öğün ekle' }))
    dialog = await screen.findByRole('dialog', { name: '3. güne öğün ekle' })
    expect(within(within(dialog).getByLabelText(/^Öğün türü/)).queryByRole('option', { name: 'Kahvaltı' })).toBeNull()
  })

  it('öğünü onayla siler', async () => {
    const { user } = await openPlan()
    await user.click(within(meal('Öğle')).getByRole('button', { name: 'Öğle öğününü sil' }))
    const dialog = await screen.findByRole('dialog', { name: 'Öğün silinsin mi?' })
    expect(within(dialog).getByText(/içindeki 4 besin silinir/)).toBeDefined()
    await user.click(within(dialog).getByRole('button', { name: 'Sil' }))
    expect(await screen.findByText('Öğün silindi.')).toBeDefined()
    expect(screen.queryByRole('region', { name: 'Öğle' })).toBeNull()
  })
})

describe('Plan işlemleri', () => {
  it('mevcut öğünleri dışarıda bırakan kısaltmayı reddeder', async () => {
    const { user } = await openPlan()
    await user.click(screen.getByRole('button', { name: 'Düzenle' }))
    const dialog = await screen.findByRole('dialog', { name: 'Planı düzenle' })
    fireEvent.change(within(dialog).getByLabelText(/^Bitiş tarihi/), { target: { value: '2026-03-03' } })
    await user.click(within(dialog).getByRole('button', { name: 'Kaydet' }))
    expect(await screen.findByText('Yeni plan süresi mevcut öğünleri dışarıda bırakıyor (gün: 2).')).toBeDefined()
  })

  it('planı başka danışana kopyalar; içerik ve toplamlar aynıdır', async () => {
    const { user, repositories } = await openPlan()
    await user.click(screen.getByRole('button', { name: 'Kopyala' }))
    const dialog = await screen.findByRole('dialog', { name: 'Planı kopyala' })
    expect(within(within(dialog).getByLabelText(/^Danışan/)).queryByRole('option', { name: /Selin/ })).toBeNull()
    await user.selectOptions(within(dialog).getByLabelText(/^Danışan/), 'Ece Deneme')
    fireEvent.change(within(dialog).getByLabelText(/^Başlangıç tarihi/), { target: { value: '2026-04-01' } })
    await user.click(within(dialog).getByRole('button', { name: 'Kopyala' }))
    expect(await screen.findByText('Plan kopyalandı.')).toBeDefined()
    expect(await screen.findByRole('heading', { name: 'Dengeli beslenme planı (örnek) (kopya)' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Ece Deneme' })).toBeDefined()

    const copy = (await repositories.mealPlans.list({ clientId: (await repositories.clients.list({ search: 'Ece' }))[0]!.id })).find((p) => p.title.endsWith('(kopya)'))!
    expect(copy).toMatchObject({ startDate: '2026-04-01', endDate: '2026-04-28' })
    const [source, copied] = [await totals(repositories), await totals(repositories, copy.id)]
    expect(copied.day(1)).toEqual(source.day(1))
    expect(copied.day(2)).toEqual(source.day(2))
  })

  it('planı onayla siler ve listeye döner', async () => {
    const { user } = await openPlan()
    await user.click(screen.getByRole('button', { name: 'Planı sil' }))
    const dialog = await screen.findByRole('dialog', { name: 'Plan silinsin mi?' })
    expect(within(dialog).getByText(/6 öğün ve 20 öğün içeriğiyle/)).toBeDefined()
    await user.click(within(dialog).getByRole('button', { name: 'Planı sil' }))
    expect(await screen.findByText('Plan silindi.')).toBeDefined()
    expect(await screen.findByRole('heading', { name: 'Beslenme planları' })).toBeDefined()
    expect(screen.queryByText('Dengeli beslenme planı (örnek)')).toBeNull()
  })
})

describe('Haftalık toplam', () => {
  it('seçili günün plan haftasını, günlerin toplamını ve öğünlü günlerin ortalamasını gösterir', async () => {
    const { repositories } = await openPlan()
    const t = await totals(repositories)
    const { meals } = await repositories.mealPlans.get(PLAN_ID)
    const days = [1, 2, 3, 4, 5, 6, 7].filter((n) => meals.some((m) => m.dayNumber === n))
    const weekEnergy = days.reduce((sum, n) => sum + t.day(n).energyKcal, 0)

    const card = screen.getByRole('heading', { name: '1. hafta toplamı' }).closest('section')!
    expect(within(card).getByText(/^1–7\. günler/).textContent).toContain(`${days.length} günde öğün var`)
    expect(within(card).getByText(formatNumber(weekEnergy, 0))).toBeDefined()
    expect(within(card).getByText(formatNumber(weekEnergy / days.length, 0))).toBeDefined()
  })

  it('başka haftadaki bir gün seçilince o haftayı gösterir', async () => {
    await openPlan(`/plans/${PLAN_ID}?day=9`)
    expect(screen.getByRole('heading', { name: '2. hafta toplamı' })).toBeDefined()
  })
})

describe('Seçenekli haftalık menü', () => {
  const OPTION_PLAN_ID = '00000005-0000-4000-8000-000000000003' // Kaan: Kahvaltı 3, Öğle 2, Akşam 2, Ara öğün 2 1 seçenek

  async function openOptionPlan() {
    const view = renderApp(`/plans/${OPTION_PLAN_ID}`)
    await screen.findByRole('heading', { name: 'Seçenekli haftalık menü (örnek)' })
    return view
  }

  it('haftalık aralığı shared hesaplamasıyla aynı gösterir; gün gezintisi yoktur', async () => {
    const { repositories } = await openOptionPlan()
    const { plan, meals, items } = await repositories.mealPlans.get(OPTION_PLAN_ID)
    const foods = new Map<string, Food>((await repositories.foods.list({ includeArchived: true })).map((f) => [f.id, f]))
    const summary = optionPlanSummary(meals, items, foods, plan.weeklyQuotas)
    const range = screen.getByRole('heading', { name: 'Haftalık aralık' }).closest('section')!
    expect(within(range).getByText(`${formatNumber(summary.weekly.min.energyKcal, 0)} – ${formatNumber(summary.weekly.max.energyKcal, 0)}`)).toBeDefined()
    expect(screen.queryByRole('heading', { name: '1. gün toplamı' })).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Kahvaltı seçenekleri' })).getByText('haftada 7 kez · 3 seçenek')).toBeDefined()
    expect(screen.getByText('Kahvaltı · 3. seçenek')).toBeDefined()
  })

  it('haftalık adetleri kaydeder ve yeni seçenek ekler', async () => {
    const { user, repositories } = await openOptionPlan()
    const input = screen.getByLabelText('Ara öğün 2 haftalık adet')
    await user.clear(input)
    await user.type(input, '6')
    await user.click(screen.getByRole('button', { name: 'Adetleri kaydet' }))
    expect(await screen.findByText('Haftalık adetler kaydedildi.')).toBeDefined()
    const types = await repositories.mealTypes.list({ includeArchived: true })
    const snack = types.find((t) => t.name === 'Ara öğün 2')!
    expect((await repositories.mealPlans.get(OPTION_PLAN_ID)).plan.weeklyQuotas).toContainEqual({ mealTypeId: snack.id, perWeek: 6 })

    // Seçeneği başka öğün türüne yeni seçenek olarak kopyalar.
    await user.click(screen.getByRole('button', { name: 'Kahvaltı · 1. seçenek öğününü kopyala' }))
    const copy = await screen.findByRole('dialog', { name: 'Öğünü kopyala' })
    await user.selectOptions(within(copy).getByLabelText('Hangi öğüne'), 'Ara öğün 2')
    await user.click(within(copy).getByRole('button', { name: 'Kopyala' }))
    expect(await screen.findByText('Ara öğün 2 · 2. seçenek kopyalandı (4 besin).')).toBeDefined()

    await user.click(within(screen.getByRole('region', { name: 'Öğle seçenekleri' })).getByRole('button', { name: 'Seçenek ekle' }))
    expect(await screen.findByText('Öğle için 3. seçenek eklendi.')).toBeDefined()
    expect(await screen.findByText('Öğle · 3. seçenek')).toBeDefined()
  })
})

describe('Metinden besin ekleme', () => {
  it('yazılan satırları besin ve grama çevirir; düzeltilen öneriyle öğüne ekler', async () => {
    const { user, repositories } = await openPlan()
    await user.click(screen.getByRole('button', { name: 'Kahvaltı öğününe metinden ekle' }))
    const dialog = await screen.findByRole('dialog', { name: 'Metinden besin ekle' })
    fireEvent.change(within(dialog).getByLabelText('Öğün içeriği'), { target: { value: '7-8 yemek kaşığı tavuk sote\n2 haşlanmış yumurta\nuzay yemeği' } })
    await user.click(within(dialog).getByRole('button', { name: 'Çözümle' }))

    expect((within(dialog).getByLabelText('7-8 yemek kaşığı tavuk sote miktarı') as HTMLInputElement).value).toBe('187,5')
    expect((within(dialog).getByLabelText('2 haşlanmış yumurta miktarı') as HTMLInputElement).value).toBe('100')
    const unknown = within(dialog).getByLabelText('uzay yemeği besini') as HTMLSelectElement
    expect(unknown.value).toBe('')
    await user.click(within(dialog).getByRole('button', { name: '2 besini öğüne ekle' }))
    expect(await screen.findByText('2 besin Kahvaltı öğününe eklendi.')).toBeDefined()

    const { items } = await repositories.mealPlans.get(PLAN_ID)
    expect(items.filter((i) => i.notes === '7-8 yemek kaşığı tavuk sote')).toEqual([expect.objectContaining({ quantity: 187.5 })])
    expect(within(meal('Kahvaltı')).getByText('Haşlanmış yumurta')).toBeDefined()
  })
})

describe('Gün ve öğün kopyalama', () => {
  it('günü seçilen günlere kopyalar', async () => {
    const { user, repositories } = await openPlan()
    await user.click(screen.getByRole('button', { name: 'Günü kopyala' }))
    const dialog = await screen.findByRole('dialog', { name: '1. günü kopyala' })
    await user.click(within(dialog).getByLabelText('5. gün'))
    await user.click(within(dialog).getByLabelText('6. gün'))
    await user.click(within(dialog).getByRole('button', { name: 'Kopyala' }))
    // 1. gün: kahvaltı 4, öğle 4, akşam 3 besin → iki güne 22 besin.
    expect(await screen.findByText('2 güne kopyalandı (22 besin).')).toBeDefined()
    const { meals } = await repositories.mealPlans.get(PLAN_ID)
    expect(meals.filter((m) => m.dayNumber === 5)).toHaveLength(3)
    expect(meals.filter((m) => m.dayNumber === 6)).toHaveLength(3)
  })

  it('öğünü dolu güne kopyalayınca besinleri mevcut öğünün sonuna ekler', async () => {
    const { user, repositories } = await openPlan()
    await user.click(screen.getByRole('button', { name: 'Kahvaltı öğününü kopyala' }))
    const dialog = await screen.findByRole('dialog', { name: 'Öğünü kopyala' })
    expect(within(dialog).queryByLabelText('1. gün')).toBeNull() // aynı türde kaynağın kendi günü seçilemez
    await user.click(within(dialog).getByLabelText('2. gün'))
    await user.click(within(dialog).getByRole('button', { name: 'Kopyala' }))
    expect(await screen.findByText('1 güne kopyalandı (4 besin).')).toBeDefined()
    const { meals, items } = await repositories.mealPlans.get(PLAN_ID)
    const types = await repositories.mealTypes.list({ includeArchived: true })
    const breakfast2 = meals.find((m) => m.dayNumber === 2 && m.mealTypeId === types.find((t) => t.name === 'Kahvaltı')!.id)!
    expect(items.filter((i) => i.planMealId === breakfast2.id)).toHaveLength(8)
  })
})

describe('Değişim girme', () => {
  it('öğüne değişim sayılarını girer, günceller ve değişim listesini gösterir', async () => {
    const { user, repositories } = await openPlan()
    const foods = await repositories.foods.list()
    const bread = foods.find((f) => f.name === 'Ekmek değişimi')!
    const milk = foods.find((f) => f.name === 'Süt değişimi')!
    const breakfastItems = async () => {
      const { meals, items } = await repositories.mealPlans.get(PLAN_ID)
      const types = await repositories.mealTypes.list({ includeArchived: true })
      const id = meals.find((m) => m.dayNumber === 1 && m.mealTypeId === types.find((t) => t.name === 'Kahvaltı')!.id)!.id
      return items.filter((i) => i.planMealId === id)
    }

    await user.click(screen.getByRole('button', { name: 'Kahvaltı öğününe değişim gir' }))
    const form = screen.getByRole('form', { name: 'Öğüne değişim gir' })
    await user.clear(within(form).getByLabelText('Ekmek değişimi adedi'))
    await user.type(within(form).getByLabelText('Ekmek değişimi adedi'), '2')
    await user.clear(within(form).getByLabelText('Süt değişimi adedi'))
    await user.type(within(form).getByLabelText('Süt değişimi adedi'), '1')
    await user.click(within(form).getByRole('button', { name: 'Kaydet' }))
    expect(await screen.findByText('Değişimler kaydedildi.')).toBeDefined()
    expect((await breakfastItems()).filter((i) => i.foodId === bread.id || i.foodId === milk.id).map((i) => i.quantity).sort()).toEqual([1, 2])
    expect(within(screen.getByRole('region', { name: 'Değişim listesi' })).getByText(/1 ekmek değişimi/)).toBeDefined()

    // Adet 0 olunca değişim öğünden kaldırılır.
    await user.click(screen.getByRole('button', { name: 'Kahvaltı öğününe değişim gir' }))
    const again = screen.getByRole('form', { name: 'Öğüne değişim gir' })
    expect((within(again).getByLabelText('Ekmek değişimi adedi') as HTMLInputElement).value).toBe('2')
    await user.clear(within(again).getByLabelText('Ekmek değişimi adedi'))
    await user.type(within(again).getByLabelText('Ekmek değişimi adedi'), '0')
    await user.click(within(again).getByRole('button', { name: 'Kaydet' }))
    await screen.findAllByText('Değişimler kaydedildi.')
    expect((await breakfastItems()).some((i) => i.foodId === bread.id)).toBe(false)
  })
})

describe('Serbest menü', () => {
  async function openTextPlan() {
    const view = renderApp('/plans')
    await screen.findByRole('table', { name: 'Plan listesi' })
    const plan = await view.repositories.mealPlans.create({
      clientId: SEED_IDS.deniz,
      title: 'Elle yazılan menü',
      startDate: '2026-03-10',
      endDate: '2026-03-12',
      notes: 'günde 2 litre su ic',
      kind: 'text',
      weeklyQuotas: [],
    })
    view.unmount()
    const again = renderApp(`/plans/${plan.id}`, view.storage)
    await screen.findByRole('heading', { name: 'Elle yazılan menü' })
    return { ...again, plan }
  }

  it('günün öğünlerini elle yazar, yazımı düzeltir, kaydeder ve değer hesaplamaz', async () => {
    const { user, repositories, plan } = await openTextPlan()
    expect(screen.queryByRole('heading', { name: '1. gün toplamı' })).toBeNull()
    const breakfast = screen.getByLabelText('Kahvaltı içeriği') as HTMLTextAreaElement
    fireEvent.change(breakfast, { target: { value: '- 2  haslanmis yumurta\n  4 yemek kasigi yogurt , 1 dilim ekmek' } })
    await user.click(within(screen.getByRole('region', { name: '1. gün menüsü' })).getByRole('button', { name: 'Yazımı düzelt' }))
    expect(breakfast.value).toBe('2 haşlanmış yumurta\n4 yemek kaşığı yoğurt, 1 dilim ekmek')
    await user.click(within(screen.getByRole('region', { name: '1. gün menüsü' })).getByRole('button', { name: 'Kaydet' }))
    expect(await screen.findByText('1. gün kaydedildi.')).toBeDefined()

    const { meals } = await repositories.mealPlans.get(plan.id)
    expect(meals).toEqual([expect.objectContaining({ dayNumber: 1, notes: '2 haşlanmış yumurta\n4 yemek kaşığı yoğurt, 1 dilim ekmek' })])

    // Metni silmek öğünü kaldırır.
    fireEvent.change(screen.getByLabelText('Kahvaltı içeriği'), { target: { value: '' } })
    await user.click(within(screen.getByRole('region', { name: '1. gün menüsü' })).getByRole('button', { name: 'Kaydet' }))
    await screen.findAllByText('1. gün kaydedildi.')
    expect((await repositories.mealPlans.get(plan.id)).meals).toHaveLength(0)
  })

  it('bir günü kaydetmek, öneriler kutusundaki kaydedilmemiş metni silmez', async () => {
    const { user } = await openTextPlan()
    fireEvent.change(screen.getByLabelText('Öneriler içeriği'), { target: { value: 'Günde 2 litre su içiniz' } })
    fireEvent.change(screen.getByLabelText('Kahvaltı içeriği'), { target: { value: 'sut ve ekmek' } })
    await user.click(within(screen.getByRole('region', { name: '1. gün menüsü' })).getByRole('button', { name: 'Kaydet' }))
    expect(await screen.findByText('1. gün kaydedildi.')).toBeDefined()
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect((screen.getByLabelText('Öneriler içeriği') as HTMLTextAreaElement).value).toBe('Günde 2 litre su içiniz')
    // Kaydedilen kutu da değerini korur.
    expect((screen.getByLabelText('Kahvaltı içeriği') as HTMLTextAreaElement).value).toBe('sut ve ekmek')
  })

  it('PDF ve Canva penceresi düzeltilmiş, sıralı belgeyi gösterir ve Canva için kopyalar', async () => {
    const { user, repositories, plan } = await openTextPlan()
    const types = await repositories.mealTypes.list()
    const byName = (name: string) => types.find((t) => t.name === name)!.id
    await repositories.mealPlans.addMeal({ mealPlanId: plan.id, dayNumber: 1, mealTypeId: byName('Akşam'), time: null, notes: 'izgara tavuk\nyagsiz salata' })
    await repositories.mealPlans.addMeal({ mealPlanId: plan.id, dayNumber: 1, mealTypeId: byName('Kahvaltı'), time: null, notes: 'sut ve ekmek' })
    let copied = ''
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (text: string) => ((copied = text), Promise.resolve()) } })

    await user.click(await screen.findByRole('button', { name: 'PDF ve Canva' }))
    const dialog = await screen.findByRole('dialog', { name: 'PDF ve Canva' })
    await user.type(within(dialog).getByLabelText('Diyetisyen adı'), 'Dyt. Deniz Kaya')
    const preview = within(dialog).getByLabelText('Belge önizlemesi')
    expect(within(preview).getByText('Elle yazılan menü')).toBeDefined()
    expect(within(preview).getByText('Deniz Örnek')).toBeDefined()
    expect(within(preview).getByText('Dyt. Deniz Kaya')).toBeDefined()
    expect(within(preview).getByText('Süt ve ekmek')).toBeDefined()

    await user.click(within(dialog).getByRole('button', { name: 'Canva için kopyala' }))
    expect(await screen.findByText(/Kopyalandı/)).toBeDefined()
    expect(copied.split('\n').slice(0, 4)).toEqual(['Elle yazılan menü', 'Danışan: Deniz Örnek', 'Tarih: 10 Mart 2026 – 12 Mart 2026', 'Diyetisyen: Dyt. Deniz Kaya'])
    // Öğünler sıralıdır (Kahvaltı, Akşam), yazım düzeltilmiştir ve notlar eklenir.
    expect(copied.indexOf('Kahvaltı:')).toBeLessThan(copied.indexOf('Akşam:'))
    expect(copied).toContain('• Süt ve ekmek')
    expect(copied).toContain('• Yağsız salata')
    expect(copied).toContain('• Günde 2 litre su iç')
  })
})

describe('Serbest menü: öneriler ve PDF teması', () => {
  it('önerileri yazar, düzeltir ve kaydeder; PDF önizlemesinde Öneriler bölümü ve tema seçimi çıkar', async () => {
    const view = renderApp('/plans')
    await screen.findByRole('table', { name: 'Plan listesi' })
    const plan = await view.repositories.mealPlans.create({
      clientId: SEED_IDS.deniz, title: 'Öneri planı', startDate: '2026-03-10', endDate: '2026-03-12', notes: null, kind: 'text', weeklyQuotas: [],
    })
    const types = await view.repositories.mealTypes.list()
    await view.repositories.mealPlans.addMeal({ mealPlanId: plan.id, dayNumber: 1, mealTypeId: types[0]!.id, time: null, notes: 'sut ve ekmek' })
    view.unmount()
    const { user, repositories } = renderApp(`/plans/${plan.id}`, view.storage)
    await screen.findByRole('heading', { name: 'Öneri planı' })

    const box = screen.getByLabelText('Öneriler içeriği') as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'gunde 2-2,5 litre su icin\nhaftada 2 gun balik' } })
    const card = screen.getByRole('region', { name: 'Öneriler' })
    await user.click(within(card).getByRole('button', { name: 'Yazımı düzelt' }))
    expect(box.value).toBe('Günde 2-2,5 litre su için\nHaftada 2 gün balık')
    await user.click(within(card).getByRole('button', { name: 'Kaydet' }))
    expect(await screen.findByText('Öneriler kaydedildi.')).toBeDefined()
    expect((await repositories.mealPlans.get(plan.id)).plan.notes).toBe('Günde 2-2,5 litre su için\nHaftada 2 gün balık')

    await user.click(screen.getByRole('button', { name: 'PDF ve Canva' }))
    const dialog = await screen.findByRole('dialog', { name: 'PDF ve Canva' })
    const preview = within(dialog).getByLabelText('Belge önizlemesi')
    expect(within(preview).getByRole('heading', { name: 'Öneriler' })).toBeDefined()
    expect(within(preview).getByText('Haftada 2 gün balık')).toBeDefined()

    // Tasarım seçimi hatırlanır.
    const lavender = within(dialog).getByRole('button', { name: 'Lavanta' })
    expect(lavender.getAttribute('aria-pressed')).toBe('false')
    await user.click(lavender)
    expect(lavender.getAttribute('aria-pressed')).toBe('true')
    expect(within(dialog).getByRole('button', { name: 'Pembe çiçek' }).getAttribute('aria-pressed')).toBe('false')
  })
})

describe('Danışana PDF: hesaplanan planlar', () => {
  async function openExport(user: ReturnType<typeof renderApp>['user']) {
    await user.click(screen.getByRole('button', { name: 'PDF ve Canva' }))
    const dialog = await screen.findByRole('dialog', { name: 'PDF ve Canva' })
    return { dialog, preview: () => within(dialog).getByLabelText('Belge önizlemesi') }
  }

  it('gün gün menüde düğme görünür; makrolar kapalı gelir ve seçim hatırlanır', async () => {
    localStorage.removeItem('diyetgo:pdf-macros')
    const { user } = await openPlan()
    const { dialog, preview } = await openExport(user)
    expect(within(preview()).getAllByText(/: [\d.,]+ (g|ml|değişim)/).length).toBeGreaterThan(0)
    expect(within(preview()).queryByText(/Gün toplamı/)).toBeNull()
    const macros = within(dialog).getByRole('checkbox', { name: 'Enerji ve makroları göster' }) as HTMLInputElement
    expect(macros.checked).toBe(false)
    await user.click(macros)
    expect(within(preview()).getAllByText(/^Gün toplamı: .* kcal/).length).toBeGreaterThan(0)
    expect(localStorage.getItem('diyetgo:pdf-macros')).toBe('1')
    localStorage.removeItem('diyetgo:pdf-macros')
  })

  it('seçenekli planda düğme görünür; plan notu yalnızca kutu işaretlenince eklenir', async () => {
    const view = renderApp('/plans/00000005-0000-4000-8000-000000000003')
    await screen.findByRole('heading', { name: 'Seçenekli haftalık menü (örnek)' })
    const { plan } = await view.repositories.mealPlans.get('00000005-0000-4000-8000-000000000003')
    const { clientId, title, startDate, endDate, kind, weeklyQuotas } = plan
    await view.repositories.mealPlans.update(plan.id, { clientId, title, startDate, endDate, kind, weeklyQuotas, notes: 'Diyetisyenin iç notu' })
    const { dialog, preview } = await openExport(view.user)
    expect(within(preview()).getByText('Kahvaltı · haftada 7 kez')).toBeDefined()
    expect(within(preview()).queryByText('Diyetisyenin iç notu')).toBeNull()
    await view.user.click(within(dialog).getByRole('checkbox', { name: 'Notları ekle' }))
    expect(await within(preview()).findByText('Diyetisyenin iç notu')).toBeDefined()
  })
})
