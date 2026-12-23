/**
 * Aboneliğin iyzico ile ödenmesi. Doğrunun kaynağı iyzico'dur: ödeme durumu tarayıcıdan veya dönüş
 * adresinden gelen bilgiyle değil, yalnızca iyzico'ya sorularak yazılır. Kart ve fatura bilgisi saklanmaz.
 */
import { checkoutSchema, isUpgrade, type BillingState, type PlanPackageId } from '@diyetgo/shared'
import { and, eq, gt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client'
import { billing, billingCancellations, billingCheckouts, subscriptions } from '../db/schema'
import { ApiError, parse } from '../errors'
import { IyzicoError, type Iyzico } from './iyzico'
import { planFor } from './plan'

const HOUR_MS = 3_600_000
/** Süresi dolmuş form bu kadar daha sorulur: kişi ödeyip sayfayı kapatmış olabilir. */
const CHECKOUT_KEEP_MS = 24 * HOUR_MS
/** Ödemesi alınamayan abonelik bu kadar gün sorulur; iyzico ödemeyi bu sürede yeniden deneyebilir. */
const RENEWAL_DAYS = 30

const unreachable = () => new ApiError('internal', 'Ödeme kuruluşuna ulaşılamadı. Birkaç dakika sonra yeniden deneyin.')
const logged = (what: string, error: unknown) => console.error(`${what}:`, error instanceof IyzicoError ? `iyzico ${error.code}` : error instanceof Error ? error.name : 'bilinmeyen hata')

const rowOf = async (db: Db, iyzico: Iyzico, authId: string) => (await db.select().from(billing).where(and(eq(billing.authId, authId), eq(billing.sandbox, iyzico.sandbox))))[0]

export async function billingState(db: Db, iyzico: Iyzico | null, authId: string): Promise<BillingState> {
  const row = iyzico ? await rowOf(db, iyzico, authId) : undefined
  return { enabled: iyzico !== null, sandbox: iyzico?.sandbox ?? true, status: row?.status ?? 'none', package: row?.package ?? null }
}

/** Ödeme formunu hazırlar ve formun kimliğini verir. */
export async function startCheckout(db: Db, iyzico: Iyzico, { authId, email }: { authId: string; email: string }, callbackUrl: string, body: unknown): Promise<string> {
  const input = parse(checkoutSchema, body)
  await refreshBilling(db, iyzico, authId)
  const [row, plan] = [await rowOf(db, iyzico, authId), await planFor(db, authId)]
  // Ödenmiş süre yeni aboneliğe aktarılamaz; kişi büyük pakete geçmiyorsa aynı günlere iki kez ödemesin.
  if ((plan.status === 'active' || row?.status === 'active') && !isUpgrade(plan.package ?? row?.package ?? null, input.package)) {
    throw new ApiError('conflict', 'Aboneliğiniz sürüyor. Süre bitmeden yalnızca daha büyük bir pakete geçebilirsiniz.')
  }

  const name = `${input.firstName} ${input.lastName}`
  let form
  try {
    form = await iyzico.startCheckout(
      input.package,
      { name: input.firstName, surname: input.lastName, email, gsmNumber: input.phone, identityNumber: input.identityNumber, billingAddress: { address: input.address, contactName: name, city: input.city, country: 'Turkey' } },
      callbackUrl,
    )
  } catch (error) {
    logged('Ödeme formu açılamadı', error)
    if (error instanceof IyzicoError && error.message) throw new ApiError('validation', `Ödeme kuruluşu bilgileri kabul etmedi: ${error.message}`)
    throw unreachable()
  }
  // Önceki form yeniden açılamasın; ödenip ödenmediği yine de sorulmaya devam eder.
  await db.update(billingCheckouts).set({ html: null }).where(eq(billingCheckouts.authId, authId))
  const [checkout] = await db
    .insert(billingCheckouts)
    .values({ authId, sandbox: iyzico.sandbox, package: input.package, token: form.token, html: form.html, expiresAt: new Date(Date.now() + form.expiresInSeconds * 1000).toISOString() })
    .returning({ id: billingCheckouts.id })
  return checkout!.id
}

/** Ödeme formunun içeriği. Kimlik tahmin edilemez ve form kısa sürede kapanır. */
export async function checkoutHtml(db: Db, id: string): Promise<string | null> {
  if (!z.uuid().safeParse(id).success) return null
  const [row] = await db.select({ html: billingCheckouts.html }).from(billingCheckouts).where(and(eq(billingCheckouts.id, id), gt(billingCheckouts.expiresAt, sql`now()`)))
  return row?.html ?? null
}

/** Açık formları, bekleyen iptalleri ve aboneliği iyzico'ya sorar, sonucu yazar. Aynı anda çalışan iki istek aynı sonuca varır. */
export async function refreshBilling(db: Db, iyzico: Iyzico, authId: string): Promise<void> {
  const open = and(eq(billingCheckouts.authId, authId), eq(billingCheckouts.sandbox, iyzico.sandbox))
  try {
    for (const checkout of await db.select().from(billingCheckouts).where(open).orderBy(billingCheckouts.createdAt)) {
      const reference = await iyzico.checkoutResult(checkout.token)
      if (reference) await adopt(db, checkout, reference)
      else if (Date.parse(checkout.expiresAt) + CHECKOUT_KEEP_MS < Date.now()) await db.delete(billingCheckouts).where(eq(billingCheckouts.id, checkout.id))
      else if (Date.parse(checkout.expiresAt) < Date.now()) await db.update(billingCheckouts).set({ html: null }).where(eq(billingCheckouts.id, checkout.id))
    }
    await runCancellations(db, iyzico, authId)
    const row = await rowOf(db, iyzico, authId)
    if (row) await syncSubscription(db, iyzico, authId, row.reference, row.package)
  } catch (error) {
    logged('Abonelik durumu alınamadı', error)
    throw unreachable()
  }
}

/**
 * Ödenen formu hesaba bağlar. Her hesabın tek aboneliği olur: büyük pakete geçilmişse veya eskisinin ödemesi
 * alınamıyorsa eskisi, değilse yenisi iptal listesine yazılır. İptal, iyzico kabul edene kadar yeniden denenir.
 */
async function adopt(db: Db, checkout: typeof billingCheckouts.$inferSelect, reference: string): Promise<void> {
  const { authId, sandbox } = checkout
  await planFor(db, authId)
  await db.transaction(async (tx) => {
    await tx.select().from(subscriptions).where(eq(subscriptions.authId, authId)).for('update')
    const [taken] = await tx.delete(billingCheckouts).where(eq(billingCheckouts.id, checkout.id)).returning({ abandoned: billingCheckouts.abandoned })
    if (!taken) return
    const cancel = (canceled: string) => tx.insert(billingCancellations).values({ reference: canceled, authId, sandbox }).onConflictDoNothing()
    const [old] = await tx.select().from(billing).where(and(eq(billing.authId, authId), eq(billing.sandbox, sandbox)))
    if (taken.abandoned || (old?.status === 'active' && !isUpgrade(old.package, checkout.package))) {
      console.error(`GEREKSİZ ABONELİK: ${reference} iptal ediliyor, alınan ödeme iyzico panelinden iade edilmeli.`)
      await cancel(reference)
      return
    }
    const values = { reference, package: checkout.package, status: 'active' as const, sandbox }
    await tx.insert(billing).values({ authId, ...values }).onConflictDoUpdate({ target: billing.authId, set: values })
    if (old && old.status !== 'canceled') await cancel(old.reference)
  })
}

async function runCancellations(db: Db, iyzico: Iyzico, authId: string): Promise<void> {
  const waiting = await db.select().from(billingCancellations).where(and(eq(billingCancellations.authId, authId), eq(billingCancellations.sandbox, iyzico.sandbox)))
  for (const { reference } of waiting) {
    try {
      await cancelAtIyzico(iyzico, reference)
      await db.delete(billingCancellations).where(eq(billingCancellations.reference, reference))
    } catch (error) {
      logged(`İptal yeniden denenecek (${reference})`, error)
    }
  }
}

/** İptal isteği reddedilirse gerçek durum sorulur: abonelik zaten bitmişse iptal edilmiş sayılır. */
async function cancelAtIyzico(iyzico: Iyzico, reference: string): Promise<void> {
  try {
    await iyzico.cancel(reference)
  } catch (error) {
    if (!['CANCELED', 'EXPIRED'].includes((await iyzico.subscription(reference)).subscriptionStatus)) throw error
  }
}

async function syncSubscription(db: Db, iyzico: Iyzico, authId: string, reference: string, packageId: PlanPackageId): Promise<void> {
  const found = await iyzico.subscription(reference)
  const status = { ACTIVE: 'active', PENDING: 'active', UNPAID: 'unpaid', CANCELED: 'canceled', EXPIRED: 'canceled', UPGRADED: null } as const
  const next = status[found.subscriptionStatus]
  // Uygulama paketi bu yolla değiştirmez; panelden değiştirilmişse ödeme başka kodla sürüyordur, "bitti" denmez.
  if (!next) return console.error(`Abonelik iyzico panelinden değiştirilmiş, elle bakılmalı: ${reference}`)
  const paid = (found.orders ?? []).filter((o) => o.orderStatus === 'SUCCESS' && o.endPeriod > 0).sort((a, b) => b.endPeriod - a.endPeriod)[0]
  await db.transaction(async (tx) => {
    // Bu arada yeni abonelik başlamışsa eski kodun durumu yazılmaz.
    const updated = await tx.update(billing).set({ status: next }).where(and(eq(billing.authId, authId), eq(billing.reference, reference))).returning({ authId: billing.authId })
    if (updated.length === 0 || !paid || paid.endPeriod < Date.now()) return
    await tx
      .update(subscriptions)
      .set({ paidUntil: sql`greatest(${subscriptions.paidUntil}, ${new Date(paid.endPeriod).toISOString()}::timestamptz)`, package: packageId })
      .where(eq(subscriptions.authId, authId))
  })
}

/** Yenilemeyi durdurur; ödenmiş sürenin sonuna kadar kullanım sürer. */
export async function cancelBilling(db: Db, iyzico: Iyzico, authId: string): Promise<void> {
  // Ödenmiş ama henüz işlenmemiş form varsa o abonelik de iptal edilsin.
  await refreshBilling(db, iyzico, authId)
  const row = await rowOf(db, iyzico, authId)
  if (!row || row.status === 'canceled') return
  try {
    await cancelAtIyzico(iyzico, row.reference)
  } catch (error) {
    logged(`Abonelik iptal edilemedi (${row.reference})`, error)
    throw unreachable()
  }
  await db.update(billing).set({ status: 'canceled' }).where(and(eq(billing.authId, authId), eq(billing.reference, row.reference)))
}

/** Hesabın verisi silinirken: açık formlar sonradan ödenirse de abonelik başlamaz. */
export async function closeBilling(db: Db, iyzico: Iyzico, authId: string): Promise<void> {
  await db.update(billingCheckouts).set({ abandoned: true, html: null }).where(eq(billingCheckouts.authId, authId))
  await cancelBilling(db, iyzico, authId)
}

/** Zamanlanmış görev: ödenmiş süresi biten abonelikleri, yarım kalan formları ve bekleyen iptalleri sorar. */
export async function refreshDueBilling(db: Db, iyzico: Iyzico): Promise<number> {
  const { sandbox } = iyzico
  const due = await db
    .select({ authId: billing.authId })
    .from(billing)
    .innerJoin(subscriptions, eq(subscriptions.authId, billing.authId))
    .where(
      and(
        eq(billing.sandbox, sandbox),
        or(
          and(eq(billing.status, 'active'), sql`coalesce(${subscriptions.paidUntil}, '-infinity') < now() + interval '1 hour'`),
          and(eq(billing.status, 'unpaid'), sql`${subscriptions.paidUntil} > now() - make_interval(days => ${RENEWAL_DAYS})`),
        ),
      ),
    )
    .orderBy(sql`random()`)
    .limit(100)
  const open = await db.selectDistinct({ authId: billingCheckouts.authId }).from(billingCheckouts).where(eq(billingCheckouts.sandbox, sandbox)).limit(100)
  const waiting = await db.selectDistinct({ authId: billingCancellations.authId }).from(billingCancellations).where(eq(billingCancellations.sandbox, sandbox)).limit(100)
  const ids = [...new Set([...due, ...open, ...waiting].map((r) => r.authId))]
  for (const authId of ids) await refreshBilling(db, iyzico, authId).catch(() => undefined)
  return ids.length
}
