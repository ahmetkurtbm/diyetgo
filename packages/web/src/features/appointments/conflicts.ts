/**
 * Saati üst üste binen planlanmış randevular. İki cihaz internetsizken aynı saate randevu yazarsa
 * eşitlemeden sonra ikisi de kalır; bu yüzden çakışma saklanmaz, veriden türetilir.
 */
import { findAppointmentConflicts, istanbulDayRangeUtc, type Appointment, type Client } from '@diyetgo/shared'
import { useRepositoryQuery } from '../../data/context'
import { today } from '../../lib/format'

export type AppointmentConflicts = {
  /** Çakışan randevular, başlangıç zamanına göre. */
  appointments: Appointment[]
  /** Yalnızca çakışma varsa doldurulur. */
  clientsById: Map<string, Client>
}

/** Bugünden itibaren `scheduled` randevulardaki çakışmalar; iptal ve tamamlananlar sayılmaz. */
export function useAppointmentConflicts(): AppointmentConflicts | undefined {
  const date = today()
  return useRepositoryQuery(
    async (r): Promise<AppointmentConflicts> => {
      const upcoming = await r.appointments.list({ from: istanbulDayRangeUtc(date).start, status: 'scheduled' })
      const appointments = upcoming.filter((a) => findAppointmentConflicts(a, upcoming).length > 0)
      const clients = appointments.length > 0 ? await r.clients.list({ includeArchived: true }) : []
      return { appointments, clientsById: new Map(clients.map((c) => [c.id, c])) }
    },
    [date],
  ).data
}
