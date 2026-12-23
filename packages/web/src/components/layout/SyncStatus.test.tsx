import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { RepositoryContext } from '../../data/context'
import type { Repositories, SyncStatus } from '../../data/repositories'
import { SyncBar, SyncIndicator } from './SyncStatus'

it('gönderilemeyen değişiklikleri bildirir; gönderilince uyarı kalkar', async () => {
  let status: SyncStatus = { state: 'offline', pending: 3, message: null }
  const listeners = new Set<() => void>()
  const now = vi.fn(async () => undefined)
  const sync = { status: () => status, now, subscribe: (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  } }
  render(
    <RepositoryContext value={{ sync } as unknown as Repositories}>
      <SyncIndicator />
      <SyncBar />
    </RepositoryContext>,
  )
  expect(screen.getByRole('status').textContent).toBe('İnternet yok. 3 değişiklik bu cihazda kayıtlı; bağlantı gelince gönderilecek.')
  expect(screen.getByRole('img', { name: 'Çevrimdışı, 3 değişiklik bekliyor' })).toBeDefined()
  await userEvent.click(screen.getByRole('button', { name: 'Şimdi dene' }))
  expect(now).toHaveBeenCalledOnce()

  act(() => {
    status = { state: 'idle', pending: 0, message: null }
    for (const listener of listeners) listener()
  })
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.getByRole('img', { name: 'Tüm değişiklikler kaydedildi' })).toBeDefined()
})
