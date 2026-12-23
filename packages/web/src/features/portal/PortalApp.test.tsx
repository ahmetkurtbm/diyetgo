import { createSeedData } from '@diyetgo/shared/seed'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { PortalApi, PortalData } from '../../data/api/portal'
import { RepositoryError } from '../../data/repositories'
import { today } from '../../lib/format'
import { PortalApp } from './PortalApp'

const seed = createSeedData(today())
const plan = seed.mealPlans.find((p) => p.kind === 'daily')!
const data: PortalData = {
  dietitianName: 'Naz Diyetisyen',
  clientName: 'Deniz Örnek',
  plans: [plan],
  meals: seed.planMeals.filter((m) => m.mealPlanId === plan.id),
  items: seed.planMealItems,
  foods: seed.foods,
  mealTypes: seed.mealTypes,
  measurements: [],
  appointments: [
    { id: 'a1', startsAt: '2099-03-10T07:00:00.000Z', endsAt: '2099-03-10T07:45:00.000Z', status: 'scheduled', meetingUrl: 'https://meet.google.com/abc' },
    { id: 'a2', startsAt: '2020-03-10T07:00:00.000Z', endsAt: '2020-03-10T07:45:00.000Z', status: 'completed', meetingUrl: null },
  ],
  canBook: true,
  requests: [],
}

const fakeApi = (overrides: Partial<PortalApi> = {}): PortalApi => ({
  connections: async () => ({ email: 'deniz@example.com', connections: [{ id: 'c1', dietitianName: 'Naz Diyetisyen' }] }),
  invite: async () => ({ dietitianName: 'Naz Diyetisyen' }),
  accept: async () => ({ id: 'c1' }),
  data: async () => data,
  addWeight: async () => undefined,
  slots: async () => ({ slots: ['2099-03-11T07:00:00.000Z', '2099-03-11T08:00:00.000Z'] }),
  requestAppointment: async () => undefined,
  withdrawRequest: async () => undefined,
  push: { key: async () => ({ publicKey: null }), subscribe: async () => undefined, unsubscribe: async () => undefined },
  leave: async () => undefined,
  ...overrides,
})

describe('danışan ekranı', () => {
  it('planı, sıradaki randevuyu ve geçmişi gösterir', async () => {
    render(<PortalApp api={fakeApi()} path="/danisan" />)
    expect(await screen.findByRole('heading', { name: 'Merhaba Deniz' })).toBeTruthy()
    expect(screen.getByText(plan.title)).toBeTruthy()
    expect(screen.getByText('10:00–10:45')).toBeTruthy()
    expect(screen.getByText('Geçmiş randevular (1)')).toBeTruthy()
    expect(screen.queryByText(/Bilinmeyen besin/)).toBeNull()
  })

  it('kiloyu virgülle kabul eder ve kaydettikten sonra yeniler', async () => {
    const user = userEvent.setup()
    const addWeight = vi.fn(async () => undefined)
    const load = vi.fn(async () => data)
    render(<PortalApp api={fakeApi({ addWeight, data: load })} path="/danisan" />)
    await user.type(await screen.findByLabelText(/Bugünkü kilom/), '71,5')
    await user.click(screen.getByRole('button', { name: 'Kaydet' }))
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2))
    expect(addWeight).toHaveBeenCalledWith('c1', 71.5)
  })

  it('boş saat seçilip istek gönderilir; görüşme düğmesi erken açılmaz', async () => {
    const user = userEvent.setup()
    const requestAppointment = vi.fn(async () => undefined)
    render(<PortalApp api={fakeApi({ requestAppointment })} path="/danisan" />)
    expect(await screen.findByText(/katılma düğmesi 15 dakika önce/)).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Görüşmeye katıl' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Randevu iste' }))
    await user.click(await screen.findByRole('button', { name: '11:00' }))
    await user.click(screen.getByRole('button', { name: 'İstek gönder' }))
    expect(requestAppointment).toHaveBeenCalledWith('c1', '2099-03-11T08:00:00.000Z')
  })

  it('bağlantı kapatılınca boş ekran açıklanır', async () => {
    const user = userEvent.setup()
    let connected = true
    const api = fakeApi({
      connections: async () => ({ email: 'deniz@example.com', connections: connected ? [{ id: 'c1', dietitianName: 'Naz Diyetisyen' }] : [] }),
      leave: async () => void (connected = false),
    })
    render(<PortalApp api={api} path="/danisan" />)
    await user.click(await screen.findByRole('button', { name: 'Diyetisyenimle bağlantıyı kapat' }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Bağlantıyı kapat' }))
    expect(await screen.findByText('Bağlı olduğunuz diyetisyen yok')).toBeTruthy()
  })

  it('kullanılmış davet bağlantısı açıklanır', async () => {
    const invite = async () => {
      throw new RepositoryError('not_found', 'Bu davet bağlantısı kullanılmış.')
    }
    render(<PortalApp api={fakeApi({ invite })} path={`/danisan/davet/${'a'.repeat(64)}`} />)
    expect(await screen.findByText('Bu davet bağlantısı kullanılmış.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Bağlan' })).toBeNull()
  })
})
