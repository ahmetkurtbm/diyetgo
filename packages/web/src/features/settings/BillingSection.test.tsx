import type { BillingState, Plan } from '@diyetgo/shared'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { AppProviders } from '../../App'
import { MemoryStorage } from '../../data/demo/memory-storage'
import { createDemoRepositories } from '../../data/demo/repositories'
import { openDemoStore } from '../../data/demo/store'
import type { OnlineControls } from '../../data/repositories'
import { BillingSection } from './BillingSection'

const NONE: BillingState = { enabled: true, sandbox: true, status: 'none', package: null }
function open(state: BillingState, status: Plan['status'], path = '/settings') {
  const billing = { state: vi.fn(async () => state), refresh: vi.fn(async () => state), checkout: vi.fn(), cancel: vi.fn(async () => ({ ...state, status: 'canceled' as const })) }
  const store = openDemoStore({ storage: new MemoryStorage() })
  if (!store.ok) throw new Error(store.error.message)
  render(
    <AppProviders repositories={createDemoRepositories(store.store)}>
      <MemoryRouter initialEntries={[path]}>
        <BillingSection online={{ billing } as unknown as OnlineControls} plan={{ status, endsAt: '2099-01-01T00:00:00.000Z', package: status === 'active' ? 'standart' : null }} />
      </MemoryRouter>
    </AppProviders>,
  )
  return { billing, user: userEvent.setup() }
}

describe('abonelik ödemesi', () => {
  it('anahtar yoksa ödeme kapalı görünür', async () => {
    open({ ...NONE, enabled: false }, 'trial')
    expect(await screen.findByText(/Ödeme henüz açılmadı/)).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('deneme süresinde abone olunur ve deneme ortamı belirtilir', async () => {
    open(NONE, 'trial')
    expect(await screen.findByRole('button', { name: 'Abone ol' })).toBeDefined()
    expect(screen.getByText(/para çekilmez/)).toBeDefined()
  })

  it('abone büyük pakete geçebilir ve iptal edebilir', async () => {
    const { billing, user } = open({ ...NONE, sandbox: false, status: 'active' }, 'active')
    expect(await screen.findByRole('button', { name: 'Büyük pakete geç' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Abone ol' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Büyük pakete geç' }))
    expect((await screen.findAllByRole('option')).map((o) => o.textContent)).toEqual([expect.stringContaining('499')])
    expect(screen.getByText(/iade yapılmaz/)).toBeDefined()
    await user.keyboard('{Escape}')
    await user.click(await screen.findByRole('button', { name: 'Aboneliği iptal et' }))
    await user.click((await screen.findAllByRole('button', { name: 'Aboneliği iptal et' })).at(-1)!)
    expect(await screen.findByText(/yenilenmeyecek/)).toBeDefined()
    expect(billing.cancel).toHaveBeenCalledOnce()
  })

  it('ödeme sayfasından dönünce sonuç bir kez sorulur; ödenmemişse başladı denmez', async () => {
    const { billing } = open(NONE, 'trial', '/settings?odeme=1')
    expect(await screen.findByRole('button', { name: 'Abone ol' })).toBeDefined()
    expect(billing.refresh).toHaveBeenCalledOnce()
    expect(screen.queryByText(/aboneliğiniz başladı/)).toBeNull()
  })

  it('büyük pakete geçişte ödeme yarım kaldıysa başladı denmez', async () => {
    open({ ...NONE, status: 'active', package: 'standart' }, 'active', '/settings?odeme=1')
    expect(await screen.findByRole('button', { name: 'Büyük pakete geç' })).toBeDefined()
    expect(screen.queryByText(/aboneliğiniz başladı/)).toBeNull()
  })
})
