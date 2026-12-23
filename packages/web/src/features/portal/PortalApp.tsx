/** Danışanın uygulaması (`/danisan`). Diyetisyen uygulamasından ayrı açılır; onun verisine erişmez. */
import { MotionConfig } from 'motion/react'
import { LogOut, Unplug } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { AppErrorBoundary } from '../../components/AppErrorBoundary'
import { InstallPrompt } from '../../components/layout/InstallPrompt'
import { Button } from '../../components/ui/Button'
import { EmptyState, ErrorState, LoadingState } from '../../components/ui/feedback'
import { Card } from '../../components/ui/layout'
import { Toaster } from '../../components/ui/Toaster'
import { goToLogin, signOut } from '../../data/api/gate'
import { createPortalApi, PORTAL_PATH, type PortalApi, type PortalConnection } from '../../data/api/portal'
import { RepositoryError } from '../../data/repositories'
import { errorMessage } from '../../lib/errors'
import { PortalHome } from './PortalHome'

/** Oturum yoksa giriş sayfasına gider; dönüşte aynı adres (davet bağlantısı dahil) açılır. */
function useRequest<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data?: T; error?: unknown }>({})
  const run = useCallback(
    () =>
      load().then(
        (data) => setState({ data }),
        (error) => {
          if (error instanceof RepositoryError && error.code === 'unauthorized') return goToLogin()
          setState((current) => ({ ...current, error }))
        },
      ),
    [load],
  )
  useEffect(() => void run(), [run])
  return { ...state, reload: run }
}

export function PortalApp({ api = createPortalApi(), path = window.location.pathname }: { api?: PortalApi; path?: string }) {
  const [client] = useState(api)
  const token = path.match(/^\/danisan\/davet\/([^/]+)\/?$/)?.[1]
  return (
    <AppErrorBoundary>
      <MotionConfig reducedMotion="user">
        <Toaster>{token ? <InviteScreen api={client} token={token} /> : <Portal api={client} />}</Toaster>
      </MotionConfig>
    </AppErrorBoundary>
  )
}

function Narrow({ children }: { children: ReactNode }) {
  return <main className="mx-auto w-full max-w-lg px-4 py-10">{children}</main>
}

function InviteScreen({ api, token }: { api: PortalApi; token: string }) {
  const load = useCallback(() => api.invite(token), [api, token])
  const { data, error, reload } = useRequest(load)
  const [failure, setFailure] = useState<string>()
  const [busy, setBusy] = useState(false)

  async function accept() {
    setBusy(true)
    setFailure(undefined)
    try {
      await api.accept(token)
      window.location.replace(PORTAL_PATH)
    } catch (reason) {
      setFailure(errorMessage(reason))
      setBusy(false)
    }
  }

  if (error instanceof RepositoryError && error.code !== 'offline') {
    return (
      <Narrow>
        <Card>
          <EmptyState
            icon={Unplug}
            title="Bağlantı kullanılamıyor"
            description={error.message}
            action={<Button onClick={() => window.location.assign(PORTAL_PATH)}>Ekranımı aç</Button>}
          />
        </Card>
      </Narrow>
    )
  }
  if (error !== undefined) return <ErrorState error={error} onRetry={reload} />
  if (!data) return <LoadingState />
  return (
    <Narrow>
      <Card className="space-y-4 p-6">
        <h1 className="text-xl font-semibold text-slate-900">{data.dietitianName} sizi davet etti</h1>
        <p className="text-sm text-slate-700">Bağlanınca diyetisyeninizin sizinle paylaştığı planları, randevularınızı ve ölçümlerinizi buradan görürsünüz. Bağlantıyı istediğiniz zaman kapatabilirsiniz.</p>
        <p className="text-sm text-slate-500">Bu daveti beklemiyorsanız sayfayı kapatın.</p>
        {failure && (
          <p role="alert" className="text-sm text-red-600">
            {failure}
          </p>
        )}
        <Button variant="primary" disabled={busy} onClick={accept}>
          Bağlan
        </Button>
      </Card>
    </Narrow>
  )
}

function Portal({ api }: { api: PortalApi }) {
  const load = useCallback(() => api.connections(), [api])
  const { data, error, reload } = useRequest(load)
  const [selected, setSelected] = useState<string>()

  if (error !== undefined && !data) return <ErrorState error={error} onRetry={reload} />
  if (!data) return <LoadingState />
  const current = data.connections.find((c) => c.id === selected) ?? data.connections[0]
  return (
    <>
      <InstallPrompt />
      <header className="border-b border-slate-200 bg-surface">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-3 px-4 py-3">
          <span className="flex min-w-0 items-center gap-2.5">
            <img src="/favicon.svg" alt="Diyetgo" className="size-8 rounded-[9px]" />
            <ConnectionPicker connections={data.connections} current={current} onChange={setSelected} />
          </span>
          <Button variant="ghost" size="sm" onClick={signOut}>
            <LogOut aria-hidden className="size-4" />
            Çıkış
          </Button>
        </div>
      </header>
      {current ? (
        <PortalHome key={current.id} api={api} connection={current} email={data.email} onLeft={reload} />
      ) : (
        <Narrow>
          <Card>
            <EmptyState
              icon={Unplug}
              title="Bağlı olduğunuz diyetisyen yok"
              description={`${data.email} hesabıyla giriş yaptınız. Diyetisyeninizin gönderdiği davet bağlantısını açın; bağlandıysanız diyetisyeniniz erişimi kapatmış olabilir.`}
            />
          </Card>
        </Narrow>
      )}
    </>
  )
}

function ConnectionPicker({ connections, current, onChange }: { connections: PortalConnection[]; current?: PortalConnection; onChange: (id: string) => void }) {
  if (connections.length < 2) return <span className="truncate text-sm font-semibold text-slate-900">{current?.dietitianName ?? 'Diyetgo'}</span>
  return (
    <select aria-label="Diyetisyen" value={current?.id} onChange={(e) => onChange(e.target.value)} className="h-10 min-w-0 rounded-md border border-slate-300 bg-surface px-2 text-sm font-semibold text-slate-900">
      {connections.map((c) => (
        <option key={c.id} value={c.id}>
          {c.dietitianName}
        </option>
      ))}
    </select>
  )
}

export default PortalApp
