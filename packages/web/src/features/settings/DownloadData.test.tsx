import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { AppProviders, AppRoutes } from '../../App'
import { MemoryStorage } from '../../data/demo/memory-storage'
import { createDemoRepositories } from '../../data/demo/repositories'
import { openDemoStore } from '../../data/demo/store'
import type { AccountControls } from '../../data/repositories'
import { today } from '../../lib/format'

const { saveBlob } = vi.hoisted(() => ({ saveBlob: vi.fn<(blob: Blob, fileName: string) => void>() }))
vi.mock('../../lib/files', async (original) => ({ ...(await original<object>()), saveBlob }))

describe('Ayarlar: verileri indirme', () => {
  it('hesaplı sürümde dosyayı tarihli adla indirir; yedekten aktarmadan önce durur', async () => {
    const opened = openDemoStore({ storage: new MemoryStorage() })
    if (!opened.ok) throw new Error(opened.error.message)
    const account = { exportBackup: vi.fn(async () => '{"version":7}') } as unknown as AccountControls
    render(
      <AppProviders repositories={{ ...createDemoRepositories(opened.store), mode: 'api', demo: null, account }}>
        <MemoryRouter initialEntries={['/settings']}>
          <AppRoutes />
        </MemoryRouter>
      </AppProviders>,
    )
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Verilerimi indir' }))
    expect(await screen.findByText('Verileriniz indirildi.')).toBeDefined()
    expect(saveBlob.mock.calls[0]![1]).toBe(`diyetgo-verilerim-${today()}.json`)
    expect(await saveBlob.mock.calls[0]![0].text()).toBe('{"version":7}')

    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings.indexOf('Verilerimi indir')).toBe(headings.indexOf('Yedekten aktar') - 1)
    expect(screen.getByRole('link', { name: 'Destek' }).getAttribute('href')).toBe('/destek')
  })
})
