/** İnternetten randevu ayarı: danışanların istek gönderebileceği çalışma saatleri. */
import { NOTICE_HOURS, SLOT_MINUTES, type BookingSettings } from '@diyetgo/shared'
import { Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { Button } from '../../components/ui/Button'
import { ErrorState, LoadingState } from '../../components/ui/feedback'
import { SelectField } from '../../components/ui/form'
import { Card, CardHeader } from '../../components/ui/layout'
import type { OnlineControls } from '../../data/repositories'
import { useSubmit } from '../../lib/use-submit'

const DAYS = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar']
const timeInput = 'h-10 rounded-md border border-slate-300 bg-surface px-2 text-sm text-slate-900 focus:border-brand-600 focus:ring-3 focus:ring-brand-600/20 focus:outline-none'

export function BookingSection({ online }: { online: OnlineControls }) {
  const [settings, setSettings] = useState<BookingSettings>()
  const [error, setError] = useState<unknown>()
  const load = useCallback(
    () =>
      online.booking().then(
        (value) => {
          setSettings(value)
          setError(undefined)
        },
        (reason) => setError(reason),
      ),
    [online],
  )
  useEffect(() => void load(), [load])

  return (
    <Card>
      <CardHeader title="İnternetten randevu" description="Bağlı danışanlarınız boş saatlerinizden birini seçip istek gönderir. Siz onaylamadan randevu kesinleşmez." />
      {settings ? <BookingForm initial={settings} onSave={online.saveBooking} /> : error === undefined ? <LoadingState /> : <ErrorState error={error} onRetry={load} />}
    </Card>
  )
}

function BookingForm({ initial, onSave }: { initial: BookingSettings; onSave: OnlineControls['saveBooking'] }) {
  const [values, setValues] = useState(initial)
  const { busy, errors, submit } = useSubmit()
  const setHours = (hours: BookingSettings['hours']) => setValues({ ...values, hours })
  const change = (index: number, field: 'start' | 'end', time: string) => setHours(values.hours.map((h, i) => (i === index ? { ...h, [field]: time } : h)))
  /** Alan hatası `hours`, `hours.0.end` gibi gelir. */
  const hoursError = Object.entries(errors).find(([field]) => field.startsWith('hours'))?.[1]

  function save(event: FormEvent) {
    event.preventDefault()
    void submit(() => onSave(values), values.enabled ? 'İnternetten randevu açık.' : 'Ayarlar kaydedildi.')
  }
  function addDay(day: number) {
    const last = values.hours.filter((h) => h.day === day).at(-1)
    setHours([...values.hours, last ? { day, start: last.end, end: last.end < '18:00' ? '18:00' : '23:00' } : { day, start: '09:00', end: '17:00' }])
  }

  return (
    <form onSubmit={save} noValidate className="space-y-5 px-5 py-4 text-sm">
      <label className="flex items-center gap-2 font-medium text-slate-800">
        <input type="checkbox" checked={values.enabled} onChange={(e) => setValues({ ...values, enabled: e.target.checked })} className="size-4 rounded border-slate-300 accent-brand-700" />
        Danışanlar randevu isteyebilsin
      </label>
      <fieldset>
        <legend className="mb-2 font-medium text-slate-700">Çalışma saatleri</legend>
        <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
          {DAYS.map((name, i) => {
            const day = i + 1
            const ranges = values.hours.map((h, index) => ({ ...h, index })).filter((h) => h.day === day)
            return (
              <li key={name} className="flex flex-wrap items-start gap-x-4 gap-y-2 px-3 py-2">
                <span className="w-24 pt-2.5 text-slate-700">{name}</span>
                <div className="flex-1 space-y-2">
                  {ranges.length === 0 && <span className="block pt-2.5 text-slate-500">Kapalı</span>}
                  {ranges.map((range) => (
                    <div key={range.index} className="flex items-center gap-2">
                      <input type="time" step={300} aria-label={`${name} başlangıç`} value={range.start} onChange={(e) => change(range.index, 'start', e.target.value)} className={timeInput} />
                      <span aria-hidden>–</span>
                      <input type="time" step={300} aria-label={`${name} bitiş`} value={range.end} onChange={(e) => change(range.index, 'end', e.target.value)} className={timeInput} />
                      <Button variant="ghost" size="sm" aria-label={`${name} ${range.start} saatini kaldır`} onClick={() => setHours(values.hours.filter((_, index) => index !== range.index))}>
                        <Trash2 aria-hidden className="size-4" />
                      </Button>
                    </div>
                  ))}
                </div>
                {ranges.length < 3 && (
                  <Button variant="ghost" size="sm" aria-label={`${name} için saat ekle`} onClick={() => addDay(day)}>
                    <Plus aria-hidden className="size-4" />
                    Saat ekle
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
        {hoursError && (
          <p role="alert" className="mt-1.5 text-xs text-red-600">
            {hoursError}
          </p>
        )}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Görüşme süresi" value={values.slotMinutes} onChange={(e) => setValues({ ...values, slotMinutes: Number(e.target.value) as BookingSettings['slotMinutes'] })}>
          {SLOT_MINUTES.map((m) => (
            <option key={m} value={m}>
              {m} dakika
            </option>
          ))}
        </SelectField>
        <SelectField label="En geç ne kadar önce istensin?" value={values.noticeHours} onChange={(e) => setValues({ ...values, noticeHours: Number(e.target.value) as BookingSettings['noticeHours'] })}>
          {NOTICE_HOURS.map((h) => (
            <option key={h} value={h}>
              {h === 0 ? 'Son ana kadar' : `${h} saat önce`}
            </option>
          ))}
        </SelectField>
      </div>
      <Button type="submit" variant="primary" disabled={busy}>
        Kaydet
      </Button>
    </form>
  )
}
