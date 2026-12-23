/**
 * API modunda uygulamayı hesaba bağlar. Oturum yoksa ziyaretçi giriş sayfasına gider; sunucuya
 * ulaşılamıyorsa cihazdaki kopya açılır. Çıkışta cihazdaki kayıtlar silinir. Kullanım şartlarının
 * güncel sürümü onaylanmamışsa uygulama yerine onay ekranı gösterilir.
 */
import { LogOut } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AccountContext } from '../../components/layout/account-context'
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog'
import { Button } from '../../components/ui/Button'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/feedback'
import { signOut } from '../../data/api/gate'
import { RepositoryError, type AccountControls, type AccountInfo, type SyncControls } from '../../data/repositories'
import { PORTAL_PATH } from '../../data/api/portal'
import { operator, TERMS_VERSION } from '../legal/legal-content'
import { TermsScreen } from './TermsScreen'

export function AuthGate({ controls, sync, children }: { controls: AccountControls; sync: SyncControls; children: ReactNode }) {
  const [account, setAccount] = useState<AccountInfo>()
  const [error, setError] = useState<unknown>()
  const [closed, setClosed] = useState(false)
  const [notice, setNotice] = useState<'offline' | 'unsent' | null>(null)

  const load = useCallback(() => {
    controls.open().then(setAccount, (reason) => {
      // Danışan kendi ekranına gider; uygulama ana ekrandan hep "/" ile açılır.
      if (reason instanceof RepositoryError && reason.code === 'client_account') return window.location.replace(PORTAL_PATH)
      // Giriş sayfası açılana kadar yükleniyor ekranı kalır.
      if (!(reason instanceof RepositoryError && reason.code === 'unauthorized')) setError(reason)
    })
  }, [controls])
  useEffect(load, [load])
  useEffect(() => controls.onClosed(() => setClosed(true)), [controls])

  function retry() {
    setError(undefined)
    load()
  }

  async function leave() {
    await controls.forgetDevice()
    signOut()
  }

  /** Çıkışta cihazdaki kopya silindiği için önce bekleyen değişiklikler gönderilir. */
  async function requestSignOut() {
    await sync.now()
    const { state, pending } = sync.status()
    if (state === 'offline') return setNotice('offline')
    if (pending > 0) return setNotice('unsent')
    await leave()
  }

  if (closed) {
    return (
      <EmptyState
        icon={LogOut}
        title="Çıkış yapıldı"
        description="Başka bir sekmede çıkış yaptınız. Kayıtlar bu cihazdan silindi."
        action={<Button variant="primary" onClick={() => window.location.reload()}>Yeniden giriş yap</Button>}
      />
    )
  }
  if (error !== undefined) return <ErrorState error={error} onRetry={retry} />
  if (!account) return <LoadingState label="Kayıtlarınız hazırlanıyor…" />
  const { name, email, canSignOut, plan } = account
  const needsTerms = operator !== null && account.termsVersion !== TERMS_VERSION

  async function acceptTerms() {
    await controls.acceptTerms(TERMS_VERSION)
    setAccount((current) => current && { ...current, termsVersion: TERMS_VERSION })
  }

  return (
    <AccountContext value={{ name, email, plan, signOut: canSignOut ? () => void requestSignOut() : null }}>
      {needsTerms ? <TermsScreen onAccept={acceptTerms} onSignOut={canSignOut ? () => void requestSignOut() : null} /> : children}
      <Dialog
        open={notice === 'offline'}
        onClose={() => setNotice(null)}
        title="Çıkış için internet gerekir"
        description="Kayıtlarınız bu cihazda duruyor. Bağlantı gelince yeniden çıkış yapın."
        size="sm"
      />
      <ConfirmDialog
        open={notice === 'unsent'}
        title="Gönderilmemiş değişiklikler var"
        description={`${sync.status().pending} değişiklik sunucuya gönderilemedi. Çıkarsanız bu değişiklikler kalıcı olarak silinir.`}
        confirmLabel="Yine de çık"
        onCancel={() => setNotice(null)}
        onConfirm={() => void leave()}
      />
    </AccountContext>
  )
}

export default AuthGate
