import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAccount } from '../../components/layout/account-context'
import { createApiRepositories } from '../../data/api/repositories'
import { AuthGate } from './AuthGate'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
const fetchMock = vi.fn<typeof fetch>()
const onUnauthorized = vi.fn()

function Name() {
  const account = useAccount()!
  return <p>{`${account.name}, ${account.signOut ? 'çıkış var' : 'çıkış yok'}`}</p>
}

function setup() {
  const { account } = createApiRepositories({ fetch: fetchMock, onUnauthorized })
  render(
    <AuthGate controls={account!}>
      <Name />
    </AuthGate>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  fetchMock.mockReset()
  onUnauthorized.mockReset()
})

describe('AuthGate', () => {
  it('giriş yapmış diyetisyene uygulamayı açar', async () => {
    fetchMock.mockResolvedValueOnce(json(200, { name: 'Ayşe', email: 'ayse@example.com', canSignOut: true }))
    setup()
    expect(await screen.findByText('Ayşe, çıkış var')).toBeDefined()
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('oturum yoksa giriş sayfasına yollar ve uygulamayı göstermez', async () => {
    fetchMock.mockResolvedValueOnce(json(401, { message: 'Önce giriş yapmalısın.' }))
    setup()
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalledOnce())
    expect(screen.queryByText(/çıkış/)).toBeNull()
    expect(screen.getByText('Oturum kontrol ediliyor…')).toBeDefined()
  })

  it('sunucuya ulaşılamazsa hata gösterir; tekrar denenebilir', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('failed'))
    const user = setup()
    expect(await screen.findByText(/Sunucuya ulaşılamadı/)).toBeDefined()
    fetchMock.mockResolvedValueOnce(json(200, { name: 'Ayşe', email: 'ayse@example.com', canSignOut: false }))
    await user.click(screen.getByRole('button', { name: /Tekrar dene/ }))
    expect(await screen.findByText('Ayşe, çıkış yok')).toBeDefined()
  })
})
