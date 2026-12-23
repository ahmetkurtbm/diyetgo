import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAccount } from '../../components/layout/account-context'
import { RepositoryError, type AccountControls, type SyncControls, type SyncStatus } from '../../data/repositories'
import { AuthGate } from './AuthGate'

const { signOut, legal } = vi.hoisted(() => ({ signOut: vi.fn(), legal: { operator: null as object | null } }))
vi.mock('../legal/legal-content', () => ({
  get operator() {
    return legal.operator
  },
  TERMS_VERSION: '2',
  legalDocuments: [
    { slug: 'kvkk', title: 'Aydınlatma', summary: '', updatedOn: '2026-01-01', sections: [{ heading: 'Veri sorumlusu', paragraphs: ['Örnek aydınlatma.'] }] },
    { slug: 'kullanim-sartlari', title: 'Şartlar', summary: '', updatedOn: '2026-01-01', sections: [{ heading: 'Hizmet', items: ['Örnek şart.'] }] },
  ],
}))
vi.mock('../../data/api/gate', () => ({ signOut, goToLogin: vi.fn() }))

const ayse = { id: 'a', name: 'Ayşe', email: 'ayse@example.com', canSignOut: true, plan: null, termsVersion: null }
const open = vi.fn<AccountControls['open']>()
const forgetDevice = vi.fn(async () => undefined)
const acceptTerms = vi.fn<AccountControls['acceptTerms']>()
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
  const controls: AccountControls = { open, forgetDevice, importBackup: vi.fn(), exportBackup: vi.fn(), addStarterFoods: vi.fn(), acceptTerms, remove: vi.fn(), onClosed: (listener) => ((closeTab = listener), () => undefined) }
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
  legal.operator = null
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

describe('AuthGate: kullanım şartları onayı', () => {
  beforeEach(() => {
    legal.operator = { name: 'Örnek', address: 'Adres', email: 'destek@example.com' }
    acceptTerms.mockResolvedValue(undefined)
  })

  it('iki kutu işaretlenmeden devam edilemez; metinler okunur; onaylanınca uygulama açılır', async () => {
    const user = setup()
    const next = await screen.findByRole('button', { name: 'Devam et' })
    expect(screen.queryByText('Ayşe')).toBeNull()
    const [terms, notice] = screen.getAllByRole('checkbox') as HTMLInputElement[]
    expect([terms!.checked, notice!.checked]).toEqual([false, false])

    await user.click(screen.getByRole('button', { name: 'Kullanım şartlarını oku' }))
    expect(await screen.findByText('Örnek şart.')).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Kapat' }))

    await user.click(terms!)
    expect((next as HTMLButtonElement).disabled).toBe(true)
    await user.click(notice!)
    await user.click(next)
    expect(await screen.findByText('Ayşe')).toBeDefined()
    expect(acceptTerms).toHaveBeenCalledWith('2')
  })

  it('onay gönderilemezse hatayı gösterir ve yeniden denenebilir', async () => {
    acceptTerms.mockRejectedValueOnce(new RepositoryError('offline', 'Sunucuya ulaşılamadı.'))
    const user = setup()
    await screen.findByRole('button', { name: 'Devam et' })
    for (const box of screen.getAllByRole('checkbox')) await user.click(box)
    await user.click(screen.getByRole('button', { name: 'Devam et' }))
    expect(await screen.findByText('Sunucuya ulaşılamadı.')).toBeDefined()
    await user.click(screen.getByRole('button', { name: 'Devam et' }))
    expect(await screen.findByText('Ayşe')).toBeDefined()
  })

  it('onay ekranından çıkış yapılabilir', async () => {
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Çıkış yap' }))
    await vi.waitFor(() => expect(signOut).toHaveBeenCalledOnce())
    expect(acceptTerms).not.toHaveBeenCalled()
  })

  it('güncel sürüm onaylıysa sorulmaz', async () => {
    open.mockResolvedValue({ ...ayse, termsVersion: '2' })
    setup()
    expect(await screen.findByText('Ayşe')).toBeDefined()
  })

  it('işletmeci bilgisi yoksa sorulmaz', async () => {
    legal.operator = null
    setup()
    expect(await screen.findByText('Ayşe')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Devam et' })).toBeNull()
  })
})
