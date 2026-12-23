/** Danışanın ana ekranı: sıradaki randevu, paylaşılan planlar, kilo ve geçmiş randevular. */
import { planDayDate, type Client, type Food, type MealType } from '@diyetgo/shared'
import { Bell, NotebookPen } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/Dialog'
import { Badge, EmptyState, ErrorState, LoadingState } from '../../components/ui/feedback'
import { TextField } from '../../components/ui/form'
import { Card, CardHeader } from '../../components/ui/layout'
import { useToast } from '../../components/ui/toast-context'
import type { PortalApi, PortalConnection, PortalData } from '../../data/api/portal'
import { errorMessage } from '../../lib/errors'
import { formatDate, formatNumber, today } from '../../lib/format'
import { enablePush } from '../../lib/push'
import { useSubmit } from '../../lib/use-submit'
import { WeightChart } from '../measurements/WeightChart'
import { notificationState } from '../reminders/reminder-settings'
import { buildPlanDocument } from '../plans/plan-document'
import { PortalAppointments } from './PortalAppointments'

const REFRESH_MS = 5 * 60_000

export function PortalHome({ api, connection, email, onLeft }: { api: PortalApi; connection: PortalConnection; email: string; onLeft: () => Promise<void> }) {
  const [data, setData] = useState<PortalData>()
  const [error, setError] = useState<unknown>()

  const load = useCallback(
    () =>
      api.data(connection.id).then(
        (value) => {
          setData(value)
          setError(undefined)
        },
        (reason) => setError(reason),
      ),
    [api, connection.id],
  )
  useEffect(() => {
    void load()
    // Ana ekrandan açılan uygulama günlerce açık kalabilir.
    let last = Date.now()
    const refresh = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < REFRESH_MS) return
      last = Date.now()
      void load()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => document.removeEventListener('visibilitychange', refresh)
  }, [load])

  if (!data) return error === undefined ? <LoadingState /> : <ErrorState error={error} onRetry={load} />
  return (
    <main className="mx-auto w-full max-w-2xl space-y-6 px-4 py-6">
      <h1 className="text-2xl font-semibold text-slate-900">Merhaba {data.clientName.split(' ')[0]}</h1>
      <PushCard api={api} />
      <PortalAppointments api={api} connectionId={connection.id} data={data} onChange={load} />
      <Plans data={data} />
      <Weight data={data} onSave={(kg) => api.addWeight(connection.id, kg)} onSaved={load} />
      <Leave api={api} connection={connection} email={email} onLeft={onLeft} />
    </main>
  )
}

/** Bildirim izni henüz sorulmadıysa gösterilir; izin verilmişse cihaz kaydı tazelenir. */
function PushCard({ api }: { api: PortalApi }) {
  const [state, setState] = useState(notificationState)
  useEffect(() => {
    if (state === 'granted') void enablePush(api.push)
  }, [api, state])
  if (state !== 'default') return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-800">
      <p className="flex items-center gap-2">
        <Bell aria-hidden className="size-4 shrink-0" />
        Randevunuz yaklaşınca haber verelim mi?
      </p>
      <Button size="sm" variant="primary" onClick={() => void Notification.requestPermission().then(setState)}>
        Bildirimlere izin ver
      </Button>
    </div>
  )
}

function Plans({ data }: { data: PortalData }) {
  const [planId, setPlanId] = useState<string>()
  // Bugünü kapsayan plan yoksa en yenisi gösterilir (liste yeniden eskiye sıralıdır).
  const day = today()
  const plan = data.plans.find((p) => p.id === planId) ?? data.plans.find((p) => p.startDate <= day && (p.endDate === null || p.endDate >= day)) ?? data.plans[0]
  if (!plan) {
    return (
      <Card>
        <CardHeader title="Beslenme planım" />
        <EmptyState icon={NotebookPen} title="Henüz paylaşılan plan yok" description="Diyetisyeniniz planınızı paylaşınca burada görünür." />
      </Card>
    )
  }
  const meals = data.meals.filter((m) => m.mealPlanId === plan.id)
  const mealIds = new Set(meals.map((m) => m.id))
  const document = buildPlanDocument(plan, { firstName: data.clientName, lastName: '' } as Client, meals, data.mealTypes as MealType[], data.dietitianName, {
    items: data.items.filter((i) => mealIds.has(i.planMealId)),
    // Toplamlar gösterilmediği için besin değerleri gerekmez.
    foodsById: new Map(data.foods.map((f) => [f.id, f as Food])),
  })
  const todayHeading = plan.kind === 'options' ? undefined : document.days.find((d) => meals.some((m) => planDayDate(plan.startDate, m.dayNumber) === day && d.heading.startsWith(`${m.dayNumber}. Gün`)))?.heading
  return (
    <Card>
      <CardHeader title={plan.title} description={document.periodLabel} />
      {data.plans.length > 1 && (
        <label className="flex items-center gap-2 border-b border-slate-200 px-5 py-3 text-sm text-slate-600">
          Plan
          <select value={plan.id} onChange={(e) => setPlanId(e.target.value)} className="h-10 min-w-0 flex-1 rounded-md border border-slate-300 bg-surface px-2 text-sm text-slate-900">
            {data.plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} ({formatDate(p.startDate)})
              </option>
            ))}
          </select>
        </label>
      )}
      {document.days.length === 0 && <EmptyState icon={NotebookPen} title="Bu planda henüz öğün yok" />}
      <div className="divide-y divide-slate-200">
        {document.days.map((d, index) => (
          <details key={`${plan.id}-${d.heading}`} open={todayHeading ? d.heading === todayHeading : plan.kind === 'options' || index === 0} className="px-5 py-3">
            <summary className="cursor-pointer font-semibold text-slate-900">
              {d.heading} {d.heading === todayHeading && <Badge tone="brand">Bugün</Badge>}
            </summary>
            <div className="mt-3 space-y-4">
              {d.meals.map((meal) => (
                <div key={meal.name}>
                  <h3 className="text-sm font-semibold text-brand-700">{meal.name}</h3>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-slate-700">
                    {meal.lines.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </details>
        ))}
      </div>
      {document.recommendations.length > 0 && (
        <div className="border-t border-slate-200 px-5 py-4">
          <h3 className="text-sm font-semibold text-slate-900">Öneriler</h3>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-slate-700">
            {document.recommendations.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  )
}

function Weight({ data, onSave, onSaved }: { data: PortalData; onSave: (kg: number) => Promise<void>; onSaved: () => Promise<void> }) {
  const { busy, errors, submit, formRef } = useSubmit()
  const [value, setValue] = useState('')
  const points = data.measurements.flatMap((m) => (m.weightKg === null ? [] : [{ date: m.measuredOn, value: m.weightKg }]))
  const last = points.at(-1)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (await submit(() => onSave(Number(value.replace(',', '.'))), 'Kilonuz kaydedildi.')) {
      setValue('')
      await onSaved()
    }
  }
  return (
    <Card>
      <CardHeader title="Kilom" description={last ? `Son ölçüm: ${formatNumber(last.value)} kg, ${formatDate(last.date)}` : undefined} />
      <WeightChart points={points} />
      <form ref={formRef} onSubmit={save} noValidate className="flex flex-wrap items-start gap-3 border-t border-slate-200 px-5 py-4">
        <div className="w-40">
          <TextField label="Bugünkü kilom (kg)" inputMode="decimal" maxLength={6} value={value} error={errors.weightKg} onChange={(e) => setValue(e.target.value)} />
        </div>
        <Button type="submit" variant="primary" className="mt-[1.625rem]" disabled={busy || value.trim() === ''}>
          Kaydet
        </Button>
      </form>
    </Card>
  )
}

function Leave({ api, connection, email, onLeft }: { api: PortalApi; connection: PortalConnection; email: string; onLeft: () => Promise<void> }) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  async function leave() {
    setOpen(false)
    try {
      await api.leave(connection.id)
      await onLeft()
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }
  return (
    <footer className="space-y-2 pb-6 text-sm text-slate-500">
      <p>Buradaki bilgiler tıbbi teşhis veya tedavi yerine geçmez.</p>
      <p className="break-words">{email} ile giriş yaptınız.</p>
      <button type="button" onClick={() => setOpen(true)} className="font-medium text-slate-600 underline">
        Diyetisyenimle bağlantıyı kapat
      </button>
      <ConfirmDialog
        open={open}
        title="Bağlantı kapatılsın mı?"
        description={`Planınızı ve randevularınızı buradan göremezsiniz. ${connection.dietitianName} kayıtlarınızı tutmaya devam eder; silinmesini ondan isteyebilirsiniz.`}
        confirmLabel="Bağlantıyı kapat"
        onCancel={() => setOpen(false)}
        onConfirm={leave}
      />
    </footer>
  )
}
