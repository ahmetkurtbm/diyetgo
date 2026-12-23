import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAccount } from '../../components/layout/account-context'
import { RepositoryError, type AccountControls, type SyncControls, type SyncStatus } from '../../data/repositories'
import { AuthGate } from './AuthGate'

const { signOut } = vi.hoisted(() => ({ signOut: vi.fn() }))
vi.mock('../../data/api/gate', () => ({ signOut, goToLogin: vi.fn() }))

const ayse = { id: 'a', name: 'Ayşe', email: 'ayse@example.com', canSignOut: true, plan: null }
const open = vi.fn<AccountControls['open']>()
const forgetDevice = vi.fn(async () => undefined)
let status: SyncStatus
let closeTab = () => {}

function Name() {
  const account = useAccount()!
  return (
    <>
      <p>{account.name}</p>
      {account.signOut && <button onClick={account.signOut}>Çıkış</button>}
    </>
  )
}

function setup() {
  const controls: AccountControls = { open, forgetDevice, importBackup: vi.fn(), remove: vi.fn(), onClosed: (listener) => ((closeTab = listener), () => undefined) }
  const sync: SyncControls = { status: () => status, subscribe: () => () => undefined, now: async () => undefined }
  render(
    <AuthGate controls={controls} sync={sync}>
      <Name />
    </AuthGate>,
  )
  return userEvent.setup()
}

beforeEach(() => {
  vi.clearAllMocks()
  status = { state: 'idle', pending: 0, message: null }
  open.mockResolvedValue(ayse)
})

describe('AuthGate', () => {
  it('başka sekmede çıkış yapılınca kayıtları göstermez ve hesabı kendiliğinden yeniden açmaz', async () => {
    setup()
    await screen.findByText('Ayşe')
    act(() => closeTab())
    expect(screen.getByText('Çıkış yapıldı')).toBeDefined()
    expect(screen.queryByText('Ayşe')).toBeNull()
    expect(open).toHaveBeenCalledOnce()
  })

  it('oturum yoksa uygulamayı göstermez', async () => {
    open.mockRejectedValue(new RepositoryError('unauthorized', 'Kapalı'))
    setup()
    await vi.waitFor(() => expect(open).toHaveBeenCalled())
    expect(screen.queryByText('Ayşe')).toBeNull()
    expect(screen.getByText('Kayıtlarınız hazırlanıyor…')).toBeDefined()
  })

  it('açılamazsa hata gösterir; tekrar denenebilir', async () => {
    open.mockRejectedValueOnce(new RepositoryError('offline', 'Sunucuya ulaşılamadı.'))
    const user = setup()
    await user.click(await screen.findByRole('button', { name: /Tekrar dene/ }))
    expect(await screen.findByText('Ayşe')).toBeDefined()
  })

  it('her şey gönderildiyse cihazdaki kopyayı silip çıkar', async () => {
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Çıkış' }))
    await vi.waitFor(() => expect(signOut).toHaveBeenCalledOnce())
    expect(forgetDevice).toHaveBeenCalledOnce()
  })

  it('internet yokken çıkmaz ve kayıtları silmez', async () => {
    status = { state: 'offline', pending: 2, message: null }
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Çıkış' }))
    expect(await screen.findByText('Çıkış için internet gerekir')).toBeDefined()
    expect(forgetDevice).not.toHaveBeenCalled()
    expect(signOut).not.toHaveBeenCalled()
  })

  it('gönderilemeyen değişiklik varsa silmeden önce sorar', async () => {
    status = { state: 'error', pending: 2, message: 'x' }
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Çıkış' }))
    expect(await screen.findByText(/2 değişiklik sunucuya gönderilemedi/)).toBeDefined()
    expect(forgetDevice).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Yine de çık' }))
    await vi.waitFor(() => expect(signOut).toHaveBeenCalledOnce())
  })
})
