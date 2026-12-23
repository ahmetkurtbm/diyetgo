/** iyzico abonelik API'si. İmza ve uçlar: https://docs.iyzico.com/en/products/subscription */
import { PLAN_PACKAGES, type PlanPackageId } from '@diyetgo/shared'
import { createHmac, randomBytes } from 'node:crypto'

const SANDBOX_URL = 'https://sandbox-api.iyzipay.com'
const LIVE_URL = 'https://api.iyzipay.com'
const TIMEOUT_MS = 20_000
const PRODUCT = 'Diyetgo'

/** iyzico isteği reddetti. Bağlantı hatası veya zaman aşımı bu türden değildir: sonucu bilinmez. */
export class IyzicoError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

type PricingPlan = { referenceCode: string; name: string; price: number; status?: string }
type Product = { referenceCode: string; name: string; pricingPlans?: PricingPlan[] }
export type Subscription = {
  referenceCode: string
  subscriptionStatus: 'ACTIVE' | 'PENDING' | 'UNPAID' | 'UPGRADED' | 'CANCELED' | 'EXPIRED'
  orders?: { orderStatus: 'WAITING' | 'SUCCESS' | 'FAILED'; startPeriod: number; endPeriod: number }[]
}
export type Customer = { name: string; surname: string; email: string; gsmNumber: string; identityNumber: string; billingAddress: { address: string; contactName: string; city: string; country: string } }

export function createIyzico({ apiKey, secretKey, live = false, fetch: fetchFn = fetch }: { apiKey: string; secretKey: string; live?: boolean; fetch?: typeof fetch }) {
  async function call<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
    const json = body ? JSON.stringify(body) : ''
    const randomKey = randomBytes(12).toString('hex')
    const signature = createHmac('sha256', secretKey).update(randomKey + path + json).digest('hex')
    const authorization = Buffer.from(`apiKey:${apiKey}&randomKey:${randomKey}&signature:${signature}`).toString('base64')
    const response = await fetchFn(`${live ? LIVE_URL : SANDBOX_URL}${path}`, {
      method,
      headers: { Authorization: `IYZWSv2 ${authorization}`, 'x-iyzi-rnd': randomKey, 'Content-Type': 'application/json' },
      ...(json && { body: json }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.status >= 500) throw new Error(`iyzico ${response.status}`)
    const data = (await response.json()) as { status?: string; errorCode?: string; errorMessage?: string }
    if (data.status !== 'success') throw new IyzicoError(data.errorCode ?? String(response.status), data.errorMessage ?? '')
    return data as T
  }

  /** Paketin iyzico'daki ödeme planı; yoksa açılır. Fiyat değişince yeni plan açılır, eski aboneler eski fiyatta kalır. */
  async function planReference(id: PlanPackageId): Promise<string> {
    const { name, monthlyPriceTry } = PLAN_PACKAGES.find((p) => p.id === id)!
    const planName = `${name} ${monthlyPriceTry} TL`
    const { data } = await call<{ data?: { items?: Product[] } }>('GET', '/v2/subscription/products')
    const product = data?.items?.find((p) => p.name === PRODUCT) ?? (await call<{ data: Product }>('POST', '/v2/subscription/products', { locale: 'tr', name: PRODUCT })).data
    const existing = product.pricingPlans?.find((p) => p.name === planName && Number(p.price) === monthlyPriceTry && (p.status ?? 'ACTIVE') === 'ACTIVE')
    if (existing) return existing.referenceCode
    const created = await call<{ data: PricingPlan }>('POST', `/v2/subscription/products/${product.referenceCode}/pricing-plans`, {
      locale: 'tr',
      name: planName,
      price: monthlyPriceTry,
      currencyCode: 'TRY',
      paymentInterval: 'MONTHLY',
      paymentIntervalCount: 1,
      planPaymentType: 'RECURRING',
    })
    return created.data.referenceCode
  }

  const subscriptionPath = (reference: string) => `/v2/subscription/subscriptions/${encodeURIComponent(reference)}`
  return {
    sandbox: !live,
    /** Kart formu; ödeme tamamlanınca iyzico kişiyi `callbackUrl`'e gönderir. */
    async startCheckout(id: PlanPackageId, customer: Customer, callbackUrl: string): Promise<{ token: string; html: string; expiresInSeconds: number }> {
      const form = await call<{ token: string; checkoutFormContent: string; tokenExpireTime?: number }>('POST', '/v2/subscription/checkoutform/initialize', {
        locale: 'tr',
        callbackUrl,
        pricingPlanReferenceCode: await planReference(id),
        subscriptionInitialStatus: 'ACTIVE',
        customer,
      })
      return { token: form.token, html: form.checkoutFormContent, expiresInSeconds: form.tokenExpireTime ?? 1800 }
    },
    /** Tamamlanan formun abonelik kodu; form henüz ödenmediyse `null`. */
    async checkoutResult(token: string): Promise<string | null> {
      try {
        const { data } = await call<{ data?: { referenceCode?: string } }>('GET', `/v2/subscription/checkoutform/${encodeURIComponent(token)}`)
        return data?.referenceCode ?? null
      } catch (error) {
        if (error instanceof IyzicoError) return null
        throw error
      }
    },
    async subscription(reference: string): Promise<Subscription> {
      const { data } = await call<{ data: Subscription & { items?: Subscription[] } }>('GET', subscriptionPath(reference))
      const found = data.items ? data.items.find((s) => s.referenceCode === reference) : data
      if (!found) throw new IyzicoError('not_found', 'Abonelik bulunamadı')
      return found
    },
    async cancel(reference: string): Promise<void> {
      await call('POST', `${subscriptionPath(reference)}/cancel`, { locale: 'tr' })
    },
  }
}
/** Anahtarlar yoksa ödeme kapalıdır. `IYZICO_LIVE=1` yazılmadıkça deneme ortamı kullanılır. */
export function iyzicoFromEnv(env: NodeJS.ProcessEnv): Iyzico | null {
  const apiKey = env.IYZICO_API_KEY?.trim()
  const secretKey = env.IYZICO_SECRET_KEY?.trim()
  return apiKey && secretKey ? createIyzico({ apiKey, secretKey, live: env.IYZICO_LIVE?.trim() === '1' }) : null
}

export type Iyzico = ReturnType<typeof createIyzico>
