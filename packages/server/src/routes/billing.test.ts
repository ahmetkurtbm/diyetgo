/** Abonelik ödemesi: durum yalnızca iyzico'dan yazılır; çift ödeme, paket değişikliği ve iptal. */
import { isTurkishId, type BillingState } from '@diyetgo/shared'
import { createHmac, randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACCOUNT_HEADER, createApp } from '../app'
import { IDENTITY_HEADER } from '../identity'
import { ownerIdFor } from '../services/account'
import { refreshDueBilling } from '../services/billing'
import { createIyzico } from '../services/iyzico'
import { planFor } from '../services/plan'
import { db, resetDatabase } from '../test/db'
import { sign, TEST_SECRET } from '../test/session'

const DAY = 86_400_000
type Sub = { status: string; plan: string; end: number | null }
/** iyzico'nun davranışını taklit eden sunucu. */
function fakeIyzico() {
  const plans: { referenceCode: string; name: string; price: number }[] = []
  const forms = new Map<string, { plan: string; sub: string | null; body: Record<string, unknown> }>()
  const subs = new Map<string, Sub>()
  let product = false
  let down = false
  let refuseCancel = false
  const calls: string[] = []
  const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status })
  const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const body = String(init?.body ?? '')
    const headers = init!.headers as Record<string, string>
    calls.push(`${init!.method} ${url.pathname}`)
    if (down) throw new TypeError('fetch failed')
    const auth = Buffer.from(headers.Authorization!.replace('IYZWSv2 ', ''), 'base64').toString()
    const signature = createHmac('sha256', 'gizli').update(headers['x-iyzi-rnd'] + url.pathname + body).digest('hex')
    if (auth !== `apiKey:anahtar&randomKey:${headers['x-iyzi-rnd']}&signature:${signature}`) return json({ status: 'failure', errorCode: '1000' }, 401)
    const data = body ? JSON.parse(body) : {}
    const parts = url.pathname.split('/').slice(3)
    if (parts[0] === 'products') {
      if (init!.method === 'GET') return json({ status: 'success', data: { items: product ? [{ referenceCode: 'urun', name: 'Diyetgo', pricingPlans: plans }] : [] } })
      if (parts.length === 1) {
        product = true
        return json({ status: 'success', data: { referenceCode: 'urun', name: 'Diyetgo' } })
      }
      const plan = { referenceCode: `plan-${data.price}`, name: data.name, price: data.price }
      plans.push(plan)
      return json({ status: 'success', data: plan })
    }
    if (parts[0] === 'checkoutform' && parts[1] === 'initialize') {
      const token = randomUUID()
      forms.set(token, { plan: data.pricingPlanReferenceCode, sub: null, body: data })
      return json({ status: 'success', token, checkoutFormContent: '<script>iyzico</script>', tokenExpireTime: 1800 })
    }
    if (parts[0] === 'checkoutform') {
      const form = forms.get(parts[1]!)
      return form?.sub ? json({ status: 'success', data: { referenceCode: form.sub } }) : json({ status: 'failure', errorCode: '1' }, 422)
    }
    const sub = subs.get(parts[1]!)
    if (!sub) return json({ status: 'failure', errorCode: '404' }, 404)
    if (parts[2] === 'cancel' && refuseCancel) throw new TypeError('fetch failed')
    if (parts[2] === 'cancel') sub.status = 'CANCELED'
    else return json({ status: 'success', data: { items: [{ referenceCode: parts[1], subscriptionStatus: sub.status, orders: sub.end ? [{ orderStatus: 'SUCCESS', startPeriod: sub.end - 30 * DAY, endPeriod: sub.end }, { orderStatus: 'WAITING', startPeriod: sub.end, endPeriod: sub.end + 30 * DAY }] : [] }] } })
    return json({ status: 'success' })
  })
  return {
    fetchFn, forms, subs, calls, plans,
    setDown: (value: boolean) => (down = value),
    setRefuseCancel: (value: boolean) => (refuseCancel = value),
    /** Kişi `index` sıradaki formda kartıyla öder. */
    pay(index: number) {
      const form = [...forms.values()][index]!
      form.sub = randomUUID()
      subs.set(form.sub, { status: 'ACTIVE', plan: form.plan, end: Date.now() + 30 * DAY })
      return form.sub
    },
  }
}

let fake: ReturnType<typeof fakeIyzico>
let app: ReturnType<typeof createApp>
let iyzico: ReturnType<typeof createIyzico>
beforeEach(async () => {
  await resetDatabase()
  fake = fakeIyzico()
  iyzico = createIyzico({ apiKey: 'anahtar', secretKey: 'gizli', fetch: fake.fetchFn as typeof fetch })
  app = createApp(db, { signingSecret: TEST_SECRET, plansOpen: true, billing: { iyzico, apiUrl: 'https://api.test', siteUrl: 'https://site.test', testers: null } })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterAll(() => db.$client.end())

const customer = { firstName: 'Naz', lastName: 'Örnek', phone: '0532 000 00 00', identityNumber: '10000000146', address: 'Örnek Sokak 1', city: 'İzmir' }
async function dietitian(target = app) {
  const user = { authId: randomUUID(), name: 'Naz', email: `${randomUUID()}@example.com` }
  const ownerId = await ownerIdFor(db, user)
  const headers = { [IDENTITY_HEADER]: await sign(user), [ACCOUNT_HEADER]: ownerId }
  const post = (path: string, body: object = {}) => request(target).post(`/api/billing/${path}`).set(headers).send(body)
  return {
    ...user, post,
    checkout: (id: string) => post('checkout', { ...customer, package: id }),
    refresh: async () => (await post('refresh').expect(200)).body as BillingState,
    state: async () => (await request(target).get('/api/billing').set(headers).expect(200)).body as BillingState,
    plan: () => planFor(db, user.authId),
    remove: () => request(target).delete('/api/account').set(headers),
    /** Ödenmiş süreyi geçmişe alır. */
    expire: () => db.$client.query("update subscriptions set paid_until = now() - interval '1 day', trial_ends_at = now() - interval '20 days' where auth_id = $1", [user.authId]),
  }
}

describe('abonelik ödemesi', () => {
  it('form ödenince abonelik başlar; fatura bilgisi saklanmaz, form ayrı adreste ve oturumsuz açılır', async () => {
    const naz = await dietitian()
    const { url } = (await naz.checkout('standart').expect(200)).body
    const path = new URL(url).pathname
    expect(new URL(url).origin).toBe('https://api.test')
    expect((await request(app).get(path).expect(200)).text).toContain('<script>iyzico</script>')
    await request(app).get(`/api/billing/form/${randomUUID()}`).expect(404)
    expect((await naz.refresh()).status).toBe('none')
    expect((await naz.plan()).status).toBe('trial')

    const back = await request(app).post('/api/billing/return').type('form').send({ token: 'uydurma' }).expect(303)
    expect(back.headers.location).toBe('https://site.test/settings?odeme=1')
    expect((await naz.plan()).status).toBe('trial')

    fake.pay(0)
    expect(await naz.refresh()).toEqual({ enabled: true, sandbox: true, status: 'active', package: 'standart' })
    expect(await naz.plan()).toMatchObject({ status: 'active', package: 'standart' })
    await request(app).get(path).expect(404)
    expect([...fake.forms.values()][0]!.body).toMatchObject({ callbackUrl: 'https://api.test/api/billing/return', customer: { gsmNumber: '+905320000000', email: naz.email } })
    const stored = JSON.stringify([(await db.$client.query('select * from billing')).rows, (await db.$client.query('select * from subscriptions')).rows, (await db.$client.query('select * from billing_checkouts')).rows])
    for (const secret of [customer.identityNumber, 'Örnek Sokak', '5320000000']) expect(stored).not.toContain(secret)
  })

  it('geçersiz bilgi iyzico\'ya gitmez; ödeme planı bir kez açılır', async () => {
    const naz = await dietitian()
    for (const bad of [{ identityNumber: '12345678901' }, { phone: '123' }, { city: '' }, { package: 'bedava' }]) await naz.post('checkout', { ...customer, package: 'standart', ...bad }).expect(400)
    expect(fake.calls).toEqual([])
    await naz.checkout('standart').expect(200)
    await naz.checkout('standart').expect(200)
    expect(fake.plans).toHaveLength(1)
  })

  it('aynı paket iki kez ödenirse ikincisi iptal edilir; süre sürerken aynı veya küçük paket alınamaz', async () => {
    const naz = await dietitian()
    await naz.checkout('standart').expect(200)
    await naz.checkout('standart').expect(200)
    const [first, second] = [fake.pay(0), fake.pay(1)]
    await Promise.all([naz.refresh(), naz.refresh(), naz.refresh()])
    expect(fake.subs.get(first)!.status).toBe('ACTIVE')
    expect(fake.subs.get(second)!.status).toBe('CANCELED')
    await naz.checkout('standart').expect(409)
    await naz.checkout('baslangic').expect(409)
    await naz.post('cancel').expect(200)
    await naz.checkout('baslangic').expect(409)
  })

  it('başkasının ödemesi hesabı etkilemez', async () => {
    const [naz, other] = [await dietitian(), await dietitian()]
    await naz.checkout('standart').expect(200)
    fake.pay(0)
    await naz.refresh()
    expect((await other.refresh()).status).toBe('none')
    await other.post('cancel').expect(200)
    expect((await naz.refresh()).status).toBe('active')
    expect((await other.plan()).status).toBe('trial')
  })

  it('büyük pakete ödeyerek geçilir; eski aboneliğin iptali başarılı olana kadar yeniden denenir', async () => {
    const naz = await dietitian()
    await naz.checkout('baslangic').expect(200)
    const old = fake.pay(0)
    await naz.refresh()
    await naz.checkout('sinirsiz').expect(200)
    await naz.refresh()
    expect((await naz.plan()).package).toBe('baslangic')
    fake.pay(1)
    fake.setRefuseCancel(true)
    expect((await naz.refresh()).status).toBe('active')
    expect((await naz.plan()).package).toBe('sinirsiz')
    expect(fake.subs.get(old)!.status).toBe('ACTIVE')
    fake.setRefuseCancel(false)
    expect(await refreshDueBilling(db, iyzico)).toBe(1)
    expect(fake.subs.get(old)!.status).toBe('CANCELED')
    expect(await refreshDueBilling(db, iyzico)).toBe(0)
  })

  it('ödenmiş form işlenmeden veya ödenmeden hesap silinirse abonelik başlamaz', async () => {
    const [naz, ece] = [await dietitian(), await dietitian()]
    await naz.checkout('standart').expect(200)
    const paid = fake.pay(0)
    await naz.remove().expect(204)
    expect(fake.subs.get(paid)!.status).toBe('CANCELED')
    await ece.checkout('standart').expect(200)
    await ece.remove().expect(204)
    const late = fake.pay(1)
    await refreshDueBilling(db, iyzico)
    expect(fake.subs.get(late)!.status).toBe('CANCELED')
    expect((await ece.plan()).status).toBe('trial')
  })

  it('aylar sonra dönen abonenin ödemesi geç işlense de süresi açılır', async () => {
    const naz = await dietitian()
    await naz.checkout('standart').expect(200)
    const sub = fake.pay(0)
    fake.subs.get(sub)!.end = null
    await naz.refresh()
    await db.$client.query("update subscriptions set paid_until = now() - interval '90 days', trial_ends_at = now() - interval '120 days'")
    fake.subs.get(sub)!.end = Date.now() + 30 * DAY
    expect(await refreshDueBilling(db, iyzico)).toBe(1)
    expect((await naz.plan()).status).toBe('active')
  })

  it('deneme ortamını yalnızca izinli e-postalar kullanır; canlıya geçince deneme kayıtları yok sayılır', async () => {
    const closed = createApp(db, { signingSecret: TEST_SECRET, plansOpen: true, billing: { iyzico, apiUrl: 'https://api.test', siteUrl: 'https://site.test', testers: ['baska@example.com'] } })
    const ece = await dietitian(closed)
    expect((await ece.state()).enabled).toBe(false)
    await ece.checkout('standart').expect(409)

    const live = createApp(db, { signingSecret: TEST_SECRET, plansOpen: true, billing: { iyzico: createIyzico({ apiKey: 'anahtar', secretKey: 'gizli', live: true, fetch: fakeIyzico().fetchFn as typeof fetch }), apiUrl: 'https://api.test', siteUrl: 'https://site.test', testers: [] } })
    const naz = await dietitian(live)
    await db.$client.query("insert into billing (auth_id, reference, package, status, sandbox) values ($1, 'deneme', 'standart', 'active', true)", [naz.authId])
    expect(await naz.refresh()).toEqual({ enabled: true, sandbox: false, status: 'none', package: null })
    await naz.checkout('standart').expect(200)
    await naz.remove().expect(204)
  })

  it('iptal yenilemeyi durdurur, ödenmiş süre kalır; veri silinince de iptal edilir', async () => {
    const naz = await dietitian()
    await naz.checkout('standart').expect(200)
    const sub = fake.pay(0)
    await naz.refresh()
    fake.setDown(true)
    await naz.remove().expect(500)
    await naz.post('cancel').expect(500)
    expect((await naz.state()).status).toBe('active')
    fake.setDown(false)
    await naz.remove().expect(204)
    expect(fake.subs.get(sub)!.status).toBe('CANCELED')
    expect((await naz.plan()).status).toBe('active')
  })

  it('ödeme alınamazsa yeniden abone olunur ve eski abonelik iptal edilir', async () => {
    const naz = await dietitian()
    await naz.checkout('standart').expect(200)
    const old = fake.pay(0)
    await naz.refresh()
    await naz.expire()
    Object.assign(fake.subs.get(old)!, { status: 'UNPAID', end: Date.now() - DAY })
    expect((await naz.refresh()).status).toBe('unpaid')
    expect((await naz.plan()).status).toBe('expired')
    await naz.checkout('standart').expect(200)
    fake.pay(1)
    expect((await naz.refresh()).status).toBe('active')
    expect(fake.subs.get(old)!.status).toBe('CANCELED')
    expect((await naz.plan()).status).toBe('active')
  })

  it('anahtar yoksa kapalıdır', async () => {
    const naz = await dietitian(createApp(db, { signingSecret: TEST_SECRET, plansOpen: true }))
    expect((await naz.state()).enabled).toBe(false)
    await naz.checkout('standart').expect(409)
  })
})

it('T.C. kimlik numarasının hanelerini denetler', () => {
  expect(isTurkishId('10000000146')).toBe(true)
  for (const bad of ['10000000145', '00000000146', '1000000014', 'abc']) expect(isTurkishId(bad)).toBe(false)
})
