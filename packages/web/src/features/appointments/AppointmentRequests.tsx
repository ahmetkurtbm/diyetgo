/** Danışanların onay bekleyen randevu istekleri. İstek yoksa veya internet kapalıysa görünmez. */
import { Check, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card, CardHeader } from '../../components/ui/layout'
import { useToast } from '../../components/ui/toast-context'
import { useRepositories, useRepositoryQuery } from '../../data/context'
import type { AppointmentRequest } from '../../data/repositories'
import { errorMessage } from '../../lib/errors'
import { formatLongDate, formatTime } from '../../lib/format'
import { fullName } from '../../lib/labels'
import { istanbulDateOf } from '@diyetgo/shared'

const REFRESH_MS = 2 * 60_000

export function AppointmentRequests() {
  const { online } = useRepositories()
  const toast = useToast()
  const clients = useRepositoryQuery((r) => r.clients.list({ includeArchived: true }), []).data
  const [requests, setRequests] = useState<AppointmentRequest[]>([])
  const [busy, setBusy] = useState<string>()

  const load = useCallback(() => online?.appointmentRequests().then(setRequests, () => undefined), [online])
  useEffect(() => {
    void load()
    const refresh = () => document.visibilityState === 'visible' && void load()
    const timer = setInterval(refresh, REFRESH_MS)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [load])

  if (!online || requests.length === 0) return null

  async function decide(id: string, accept: boolean) {
    setBusy(id)
    try {
      await online!.decideRequest(id, accept)
      toast.success(accept ? 'Randevu onaylandı.' : 'İstek reddedildi.')
    } catch (error) {
      toast.error(errorMessage(error))
    }
    await load()
    setBusy(undefined)
  }

  return (
    <Card className="mb-6">
      <CardHeader title="Randevu istekleri" description="Onaylayınca randevu oluşur ve danışana bildirilir." />
      <ul className="divide-y divide-slate-100">
        {requests.map((request) => {
          const client = clients?.find((c) => c.id === request.clientId)
          const name = client ? fullName(client) : 'Danışan'
          const when = `${formatLongDate(istanbulDateOf(request.startsAt))}, ${formatTime(request.startsAt)}–${formatTime(request.endsAt)}`
          return (
            <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">{name}</p>
                <p className="text-sm text-slate-600">{when}</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="primary" disabled={busy !== undefined} aria-label={`${name}, ${when} isteğini onayla`} onClick={() => decide(request.id, true)}>
                  <Check aria-hidden className="size-4" />
                  Onayla
                </Button>
                <Button size="sm" disabled={busy !== undefined} aria-label={`${name}, ${when} isteğini reddet`} onClick={() => decide(request.id, false)}>
                  <X aria-hidden className="size-4" />
                  Reddet
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
