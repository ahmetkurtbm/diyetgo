/** Danışanın randevuları: görüşmeye katılma, bekleyen istekler ve boş saatten randevu isteme. */
import { istanbulDateOf } from '@diyetgo/shared'
import { CalendarDays } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Badge, EmptyState, ErrorState, LoadingState } from '../../components/ui/feedback'
import { Card, CardHeader } from '../../components/ui/layout'
import { useToast } from '../../components/ui/toast-context'
import type { PortalApi, PortalData } from '../../data/api/portal'
import { errorMessage } from '../../lib/errors'
import { formatLongDate, formatTime, formatWeekdayDate } from '../../lib/format'
import { appointmentStatusLabels } from '../../lib/labels'
import { JoinMeeting } from '../appointments/Meeting'

/** Katılma düğmesi randevudan bu kadar önce açılır. */
const JOIN_EARLY_MS = 15 * 60_000

/** Düğme ve "yaklaşan" ayrımı sayfa açık kalınca da güncellensin. */
function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function PortalAppointments({ api, connectionId, data, onChange }: { api: PortalApi; connectionId: string; data: PortalData; onChange: () => Promise<void> }) {
  const toast = useToast()
  const now = useNow()
  const [booking, setBooking] = useState(false)
  const upcoming = data.appointments.filter((a) => Date.parse(a.endsAt) > now && a.status === 'scheduled')
  const past = data.appointments.filter((a) => !upcoming.includes(a)).reverse()

  async function run(action: () => Promise<void>, success: string) {
    try {
      await action()
      toast.success(success)
      setBooking(false)
    } catch (error) {
      toast.error(errorMessage(error))
    }
    await onChange()
  }

  return (
    <Card>
      <CardHeader
        title="Randevularım"
        actions={
          data.canBook &&
          !booking && (
            <Button size="sm" variant="primary" onClick={() => setBooking(true)}>
              Randevu iste
            </Button>
          )
        }
      />
      {booking && <SlotPicker load={() => api.slots(connectionId)} onPick={(startsAt) => run(() => api.requestAppointment(connectionId, startsAt), 'İsteğiniz gönderildi. Diyetisyeniniz onaylayınca kesinleşir.')} onCancel={() => setBooking(false)} />}
      {upcoming.length + data.requests.length === 0 && !booking && <EmptyState icon={CalendarDays} title="Yaklaşan randevunuz yok" />}
      <ul className="divide-y divide-slate-100">
        {upcoming.map((a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div>
              <p className="font-semibold text-slate-900">{formatWeekdayDate(a.startsAt)}</p>
              <p className="text-sm text-slate-600">
                {formatTime(a.startsAt)}–{formatTime(a.endsAt)}
              </p>
            </div>
            {a.meetingUrl && (now >= Date.parse(a.startsAt) - JOIN_EARLY_MS ? <JoinMeeting url={a.meetingUrl} /> : <p className="text-sm text-slate-500">Görüntülü görüşme; katılma düğmesi 15 dakika önce açılır.</p>)}
          </li>
        ))}
        {data.requests.map((request) => (
          <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div>
              <p className="font-semibold text-slate-900">{formatWeekdayDate(request.startsAt)}</p>
              <p className="text-sm text-slate-600">
                {formatTime(request.startsAt)}–{formatTime(request.endsAt)}
              </p>
            </div>
            <span className="flex items-center gap-2">
              <Badge tone={request.declined ? 'neutral' : 'warning'}>{request.declined ? 'Onaylanmadı' : 'Onay bekliyor'}</Badge>
              <Button size="sm" variant="ghost" onClick={() => run(() => api.withdrawRequest(connectionId, request.id), request.declined ? 'Kaldırıldı.' : 'İstek geri çekildi.')}>
                {request.declined ? 'Kaldır' : 'Geri çek'}
              </Button>
            </span>
          </li>
        ))}
      </ul>
      {past.length > 0 && (
        <details className="border-t border-slate-200 px-5 py-3 text-sm">
          <summary className="cursor-pointer font-medium text-slate-600">Geçmiş randevular ({past.length})</summary>
          <ul className="mt-2 space-y-1.5">
            {past.map((a) => (
              <li key={a.id} className="flex justify-between gap-3 text-slate-600">
                <span>
                  {formatWeekdayDate(a.startsAt)} {formatTime(a.startsAt)}
                </span>
                <span>{appointmentStatusLabels[a.status]}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </Card>
  )
}

function SlotPicker({ load, onPick, onCancel }: { load: () => Promise<{ slots: string[] }>; onPick: (startsAt: string) => Promise<void>; onCancel: () => void }) {
  const [slots, setSlots] = useState<string[]>()
  const [error, setError] = useState<unknown>()
  const [date, setDate] = useState<string>()
  const [picked, setPicked] = useState<string>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    load().then((value) => setSlots(value.slots), setError)
    // Saatler pencere açılırken bir kez alınır.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (error !== undefined) return <ErrorState error={error} />
  if (!slots) return <LoadingState />
  const dates = [...new Set(slots.map((s) => istanbulDateOf(s)))]
  const day = date ?? dates[0]
  return (
    <div className="space-y-4 border-b border-slate-200 bg-slate-50 px-5 py-4">
      {day === undefined ? (
        <p className="text-sm text-slate-600">Önümüzdeki 30 günde boş saat yok. Diyetisyeninizle görüşün.</p>
      ) : (
        <>
          <label className="block text-sm font-medium text-slate-700">
            Gün
            <select
              value={day}
              onChange={(e) => {
                setDate(e.target.value)
                setPicked(undefined)
              }}
              className="mt-1.5 block h-11 w-full rounded-md border border-slate-300 bg-surface px-3 text-sm text-slate-900"
            >
              {dates.map((d) => (
                <option key={d} value={d}>
                  {formatLongDate(d)}
                </option>
              ))}
            </select>
          </label>
          <div role="group" aria-label="Saat" className="flex flex-wrap gap-2">
            {slots
              .filter((s) => istanbulDateOf(s) === day)
              .map((s) => (
                <Button key={s} variant={s === picked ? 'primary' : 'secondary'} aria-pressed={s === picked} onClick={() => setPicked(s)}>
                  {formatTime(s)}
                </Button>
              ))}
          </div>
        </>
      )}
      <div className="flex gap-2">
        <Button
          variant="primary"
          disabled={!picked || busy}
          onClick={async () => {
            setBusy(true)
            await onPick(picked!)
            setBusy(false)
          }}
        >
          İstek gönder
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Vazgeç
        </Button>
      </div>
    </div>
  )
}
