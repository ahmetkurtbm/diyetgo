/** Aboneliğin internetten ödenmesi: abone olma, büyük pakete geçme ve iptal. */
import { isUpgrade, PLAN_PACKAGES, type BillingState, type Plan, type PlanPackageId } from '@diyetgo/shared'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog'
import { SelectField, TextField } from '../../components/ui/form'
import type { OnlineControls } from '../../data/repositories'
import { formatPrice } from '../../lib/format'
import { useSubmit } from '../../lib/use-submit'

/** Paket ve bitiş tarihi hesapla birlikte gelir; değişince uygulama yeniden açılır. */
const reopen = () => window.location.assign('/settings')

export function BillingSection({ online, plan }: { online: OnlineControls; plan: Plan }) {
  const { billing } = online
  const [params, setParams] = useSearchParams()
  const [state, setState] = useState<BillingState>()
  const [open, setOpen] = useState<'checkout' | 'cancel' | null>(null)
  const { busy, submit } = useSubmit()
  const returned = params.has('odeme')
  const asked = useRef(false)

  useEffect(() => {
    if (!returned) void billing.state().then(setState, () => undefined)
  }, [billing, returned])
  // Ödeme sayfasından dönüldü: sonuç ödeme kuruluşuna sorulur.
  useEffect(() => {
    if (!returned || asked.current) return
    asked.current = true
    void submit(async () => {
      const next = await billing.refresh()
      // Büyük pakete geçerken eski abonelik zaten etkindir; paket değişmediyse yeni ödeme alınmamıştır.
      if (next.status !== 'active' || (plan.status === 'active' && next.package === plan.package)) throw new Error('Ödeme tamamlanmadı. Kartınızdan para çekildiyse birkaç dakika içinde buraya yansır.')
    }, 'Ödemeniz alındı, aboneliğiniz başladı.').then((paid) => (paid ? setTimeout(reopen, 1500) : setParams({}, { replace: true })))
  })

  if (returned) return <p className="py-2 text-slate-600">Ödemeniz kontrol ediliyor…</p>
  if (!state) return null
  if (!state.enabled) return <p className="text-slate-500">Ödeme henüz açılmadı. Açılınca buradan abone olabileceksiniz.</p>

  const paid = plan.status === 'active'
  // Süre sürerken yalnızca daha büyük pakete geçilebilir.
  const choices = PLAN_PACKAGES.filter(({ id }) => !paid || isUpgrade(plan.package, id))
  return (
    <div className="space-y-3 pt-3">
      {state.sandbox && <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">Ödeme deneme ortamında. Gerçek kart bilgisi girmeyin, para çekilmez.</p>}
      {state.status === 'unpaid' && <p className="text-red-700">Son ödemeniz alınamadı. Kartınızı değiştirmek için yeniden abone olun.</p>}
      {state.status === 'canceled' && paid && <p className="text-slate-600">Aboneliğiniz yenilenmeyecek; ödenmiş sürenin sonuna kadar kullanabilirsiniz.</p>}
      <div className="flex flex-wrap gap-2">
        {(paid ? choices.length > 0 : state.status !== 'active') && (
          <Button variant={paid ? 'secondary' : 'primary'} onClick={() => setOpen('checkout')}>
            {paid ? 'Büyük pakete geç' : 'Abone ol'}
          </Button>
        )}
        {(state.status === 'active' || state.status === 'unpaid') && <Button onClick={() => setOpen('cancel')}>Aboneliği iptal et</Button>}
      </div>

      <Dialog open={open === 'checkout'} onClose={() => setOpen(null)} title={paid ? 'Büyük pakete geç' : 'Abone ol'} description="Kart bilgilerinizi sonraki sayfada, iyzico'nun formuna girersiniz.">
        {open === 'checkout' && <CheckoutForm online={online} packages={choices} upgrade={paid} />}
      </Dialog>
      <ConfirmDialog
        open={open === 'cancel'}
        title="Aboneliği iptal et"
        description="Kartınızdan yeni ödeme alınmaz. Ödenmiş sürenizin sonuna kadar kullanmaya devam edersiniz, kayıtlarınız silinmez. Süre bitince başka bir paketle yeniden abone olabilirsiniz."
        confirmLabel="Aboneliği iptal et"
        busy={busy}
        onCancel={() => setOpen(null)}
        onConfirm={() =>
          void submit(async () => setState(await billing.cancel()), 'Aboneliğiniz iptal edildi.').then((done) => {
            if (done) setOpen(null)
          })
        }
      />
    </div>
  )
}

const EMPTY = { firstName: '', lastName: '', phone: '', identityNumber: '', address: '', city: '' }

type Package = (typeof PLAN_PACKAGES)[number]

function CheckoutForm({ online, packages, upgrade }: { online: OnlineControls; packages: readonly Package[]; upgrade: boolean }) {
  const [packageId, setPackageId] = useState<PlanPackageId>(packages[0]!.id)
  const [values, setValues] = useState(EMPTY)
  const { busy, errors, submit } = useSubmit()
  const field = (name: keyof typeof EMPTY) => ({ required: true, value: values[name], error: errors[name], onChange: (e: { target: { value: string } }) => setValues({ ...values, [name]: e.target.value }) })

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    void submit(async () => {
      const { url } = await online.billing.checkout({ package: packageId, ...values })
      window.location.assign(url)
    }, 'Ödeme sayfası açılıyor.')
  }
  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      <SelectField label="Paket" value={packageId} onChange={(e) => setPackageId(e.target.value as PlanPackageId)}>
        {packages.map(({ id, name, monthlyPriceTry }) => (
          <option key={id} value={id}>
            {name} · {formatPrice(monthlyPriceTry)} / ay
          </option>
        ))}
      </SelectField>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Ad" autoComplete="given-name" {...field('firstName')} />
        <TextField label="Soyad" autoComplete="family-name" {...field('lastName')} />
        <TextField label="Cep telefonu" type="tel" autoComplete="tel" placeholder="5xx xxx xx xx" {...field('phone')} />
        <TextField label="T.C. kimlik no" inputMode="numeric" autoComplete="off" {...field('identityNumber')} />
      </div>
      <TextField label="Fatura adresi" autoComplete="street-address" {...field('address')} />
      <TextField label="Şehir" autoComplete="address-level1" {...field('city')} />
      {upgrade && <p className="text-sm text-amber-900">Yeni paketin ilk ayı bugün ödenir ve eski aboneliğiniz sona erer. Eski paketin kalan günleri için iade yapılmaz.</p>}
      <p className="text-xs text-slate-500">İlk ödeme hemen alınır, abonelik her ay kendiliğinden yenilenir ve buradan iptal edilebilir. Bu bilgiler yalnızca iyzico'ya gönderilir, Diyetgo'da saklanmaz.</p>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={busy}>
          {busy ? 'Açılıyor…' : 'Ödemeye geç'}
        </Button>
      </div>
    </form>
  )
}
