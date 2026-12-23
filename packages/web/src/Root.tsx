import { lazy, Suspense } from 'react'
import App from './App.tsx'
import type { DataSource } from './data'
import { AppErrorBoundary } from './components/AppErrorBoundary'
import { StartupErrorPage } from './features/startup/StartupErrorPage'

// Oturum yalnızca API modunda gerekir.
const AuthGate = lazy(() => import('./features/auth/AuthGate'))

/** Veri kaynağına göre uygulamayı açar: başlatma hatası, demo modu veya oturumlu API modu. */
export function Root({ source }: { source: DataSource }) {
  if (!source.ok) {
    return (
      <StartupErrorPage
        message={source.kind === 'demo_storage' ? source.error.message : source.message}
        onReset={
          source.kind === 'demo_storage'
            ? () => {
                source.resetStorage()
                window.location.reload()
              }
            : undefined
        }
      />
    )
  }
  const { demo, account, sync } = source.repositories
  const app = <App repositories={source.repositories} />
  const content =
    account === null || sync === null ? (
      app
    ) : (
      <Suspense fallback={null}>
        <AuthGate controls={account} sync={sync}>{app}</AuthGate>
      </Suspense>
    )
  return (
    <AppErrorBoundary
      onReset={
        demo
          ? () => {
              void demo.reset().then(() => window.location.reload())
            }
          : undefined
      }
    >
      {content}
    </AppErrorBoundary>
  )
}
