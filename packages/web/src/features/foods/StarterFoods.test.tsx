import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { AppProviders, AppRoutes } from '../../App'
import { MemoryStorage } from '../../data/demo/memory-storage'
import { createDemoRepositories } from '../../data/demo/repositories'
import { openDemoStore } from '../../data/demo/store'
import type { AccountControls, Repositories } from '../../data/repositories'

/** Besin listesi boş bir depo; `account` verilirse hesaplı sürüm gibi davranır. */
function renderEmpty(account: AccountControls | null) {
  const opened = openDemoStore({ storage: new MemoryStorage() })
  if (!opened.ok) throw new Error(opened.error.message)
  const demo = createDemoRepositories(opened.store)
  const repositories: Repositories = { ...demo, mode: account ? 'api' : 'demo', demo: null, account, foods: { ...demo.foods, list: async () => [] } }
  render(
    <AppProviders repositories={repositories}>
      <MemoryRouter initialEntries={['/foods']}>
        <AppRoutes />
      </MemoryRouter>
    </AppProviders>,
  )
  return userEvent.setup()
}

describe('Hazır besin listesi', () => {
  it('boş listede düğmeyle eklenir', async () => {
    const addStarterFoods = vi.fn(async () => ({ added: 12, existing: 0 }))
    const user = renderEmpty({ addStarterFoods } as unknown as AccountControls)
    await user.click(await screen.findByRole('button', { name: 'Hazır besin listesini ekle' }))
    expect(await screen.findByText('12 besin eklendi.')).toBeDefined()
    expect(screen.getByText('Temel besinlerin değerleri USDA FoodData Central kaynaklıdır; yemekler ve yerel ürünler yaklaşıktır, işaretlidir.')).toBeDefined()
    expect(addStarterFoods).toHaveBeenCalledOnce()
  })

  it('demo modunda düğme yoktur', async () => {
    renderEmpty(null)
    expect(await screen.findByText('Henüz besin yok')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Hazır besin listesini ekle' })).toBeNull()
  })
})
