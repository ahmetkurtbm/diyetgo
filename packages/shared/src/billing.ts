/** Aboneliğin internetten ödenmesi: fatura bilgileri ve ödeme durumu. */
import { z } from 'zod'
import { PLAN_PACKAGES, type PlanPackageId } from './plan'
import './zod-tr'

/** T.C. kimlik numarasının son iki hanesi ilk hanelerden hesaplanır; yazım hatası burada yakalanır. */
export function isTurkishId(value: string): boolean {
  if (!/^[1-9]\d{10}$/.test(value)) return false
  const d = [...value].map(Number) as number[]
  const odd = d[0]! + d[2]! + d[4]! + d[6]! + d[8]!
  const even = d[1]! + d[3]! + d[5]! + d[7]!
  const tenth = (((odd * 7 - even) % 10) + 10) % 10
  return d[9] === tenth && d[10] === d.slice(0, 10).reduce((a, b) => a + b, 0) % 10
}

const text = (label: string, max: number) => z.string().trim().min(2, `${label} gerekli`).max(max)
export const packageIdSchema = z.enum(PLAN_PACKAGES.map(({ id }) => id) as [PlanPackageId, ...PlanPackageId[]])

/** Ödeme kuruluşunun istediği bilgiler; Diyetgo'da saklanmaz. */
export const checkoutSchema = z.object({
  package: packageIdSchema,
  firstName: text('Ad', 60),
  lastName: text('Soyad', 60),
  phone: z
    .string()
    .transform((value) => value.replace(/[\s()-]/g, '').replace(/^(\+?90|0)?/, ''))
    .refine((value) => /^5\d{9}$/.test(value), 'Cep telefonunu 5xx xxx xx xx biçiminde yazın')
    .transform((value) => `+90${value}`),
  identityNumber: z.string().trim().refine(isTurkishId, 'T.C. kimlik numarası geçersiz'),
  address: text('Adres', 250),
  city: text('Şehir', 60),
})
export type CheckoutInput = z.input<typeof checkoutSchema>

export type BillingState = {
  /** Ödeme anahtarları girilmemişse kapalıdır. */
  enabled: boolean
  /** Deneme ortamı: gerçek kart çekilmez. */
  sandbox: boolean
  /** `active`: yenilenir; `unpaid`: son ödeme alınamadı; `canceled`: dönem sonunda biter. */
  status: 'none' | 'active' | 'unpaid' | 'canceled'
  /** iyzico'daki aboneliğin paketi. */
  package: PlanPackageId | null
}

const limitOf = (id: PlanPackageId) => PLAN_PACKAGES.find((p) => p.id === id)!.clientLimit ?? Infinity
/** Süre sürerken yalnızca daha büyük pakete geçilir; küçük pakete dönem bitince başlanır. */
export const isUpgrade = (from: PlanPackageId | null, to: PlanPackageId) => from !== null && limitOf(to) > limitOf(from)
