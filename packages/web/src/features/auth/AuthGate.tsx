/** API modunda uygulamayı oturuma bağlar. Oturum yoksa API katmanı ziyaretçiyi giriş sayfasına yollar. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AccountContext, type Account } from '../../components/layout/account-context'
import { ErrorState, LoadingState } from '../../components/ui/feedback'
import { signOut } from '../../data/api/gate'
import { RepositoryError, type AccountControls } from '../../data/repositories'

export function AuthGate({ controls, children }: { controls: AccountControls; children: ReactNode }) {
  const [account, setAccount] = useState<Account>()
  const [error, setError] = useState<unknown>()

  const load = useCallback(() => {
    controls.me().then(
      ({ name, email, canSignOut }) => setAccount({ name, email, signOut: canSignOut ? signOut : null }),
      (reason) => {
        // Giriş sayfası açılana kadar yükleniyor ekranı kalır.
        if (!(reason instanceof RepositoryError && reason.code === 'unauthorized')) setError(reason)
      },
    )
  }, [controls])
  useEffect(load, [load])

  function retry() {
    setError(undefined)
    load()
  }

  if (error !== undefined) return <ErrorState error={error} onRetry={retry} />
  if (!account) return <LoadingState label="Oturum kontrol ediliyor…" />
  return <AccountContext value={account}>{children}</AccountContext>
}

export default AuthGate
