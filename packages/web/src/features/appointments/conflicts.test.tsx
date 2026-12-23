import { act, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { AppointmentStatus } from '@diyetgo/shared'
import { formatLongDate } from '../../lib/format'
import { fixDate, renderApp } from '../../test-utils'

fixDate()

// Seed: Deniz 10 Mart 10:00–10:45 (İstanbul) planlandı. İki cihazdan gelen kayıt, repository'nin
// çakışma kontrolünden geçmeden doğrudan depolamaya yazılır.
function addOverlapping(store: ReturnType<typeof renderApp>['store'], startsAt: string, status: AppointmentStatus = 'scheduled') {
  const { data } = store.read()
  const base = data.appointments.find((a) => a.startsAt === '2026-03-10T07:00:00.000Z')!
  const ece = data.clients.find((c) => c.firstName === 'Ece')!
  act(() => {
    store.write({
      ...data,
      appointments: [
        ...data.appointments,
        { ...base, id: '00000009-0000-4000-8000-000000000001', clientId: ece.id, startsAt, endsAt: new Date(Date.parse(startsAt) + 30 * 60_000).toISOString(), status },
      ],
    })
    store.notify()
  })
}

const notice = () => screen.queryByRole('complementary', { name: 'Randevu çakışması' })

describe('Randevu çakışması uyarısı', () => {
  it('çakışan randevuları üstte ve listede gösterir; giderilince kaybolur', async () => {
    const { store, repositories } = renderApp('/appointments')
    await screen.findByRole('region', { name: formatLongDate('2026-03-10') })
    expect(notice()).toBeNull()
    expect(screen.queryByText('Çakışıyor')).toBeNull()

    addOverlapping(store, '2026-03-10T07:30:00.000Z')
    expect((await screen.findByText(/2 randevunuz/)).textContent).toBe('2 randevunuz aynı saatte: Deniz Örnek ve Ece Deneme, 10 Mart 10:00.')
    expect(within(notice()!).getByRole('link', { name: 'Randevulara git' }).getAttribute('href')).toBe('/appointments')
    expect(await within(screen.getByRole('region', { name: formatLongDate('2026-03-10') })).findAllByText('Çakışıyor')).toHaveLength(2)

    await act(async () => {
      await repositories.appointments.cancel('00000009-0000-4000-8000-000000000001')
    })
    await expect.poll(notice).toBeNull()
    await expect.poll(() => screen.queryByText('Çakışıyor')).toBeNull()
  })

  it.each([
    ['bitişik randevu', '2026-03-10T07:45:00.000Z', 'scheduled'],
    ['iptal edilen', '2026-03-10T07:30:00.000Z', 'cancelled'],
    ['tamamlanan', '2026-03-10T07:30:00.000Z', 'completed'],
  ] as const)('%s çakışma sayılmaz', async (_, startsAt, status) => {
    const { store } = renderApp('/appointments')
    await screen.findByRole('region', { name: formatLongDate('2026-03-10') })
    addOverlapping(store, startsAt, status)
    await expect.poll(() => screen.getByRole('region', { name: formatLongDate('2026-03-10') }).querySelectorAll('li').length).toBe(2)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(notice()).toBeNull()
    expect(screen.queryByText('Çakışıyor')).toBeNull()
  })
})
