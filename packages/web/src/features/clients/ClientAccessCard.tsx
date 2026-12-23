/** Danışanın kendi ekranına daveti: bağlantı üretme, kimin bağlı olduğunu görme ve erişimi kapatma. */
import type { Client } from '@diyetgo/shared'
import { Copy, Link2, MessageCircle, UserX } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/Dialog'
import { ErrorState, LoadingState } from '../../components/ui/feedback'
import { Card, CardHeader } from '../../components/ui/layout'
import { useToast } from '../../components/ui/toast-context'
import { inviteUrl } from '../../data/api/portal'
import type { ClientAccess, OnlineControls } from '../../data/repositories'
import { errorMessage } from '../../lib/errors'
import { formatDateTime } from '../../lib/format'
import { fullName } from '../../lib/labels'

export function ClientAccessCard({ client, online }: { client: Client; online: OnlineControls }) {
  const toast = useToast()
  const [access, setAccess] = useState<ClientAccess>()
  const [error, setError] = useState<unknown>()
  const [link, setLink] = useState<string>()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  const load = useCallback(() => {
    setError(undefined)
    online.clientAccess(client.id).then(setAccess, setError)
  }, [client.id, online])
  useEffect(load, [load])

  async function run(action: () => Promise<void>) {
    setBusy(true)
    try {
      await action()
    } catch (reason) {
      toast.error(errorMessage(reason))
    } finally {
      setBusy(false)
    }
  }
  const invite = () =>
    run(async () => {
      const { token, expiresAt } = await online.invite(client.id)
      setLink(inviteUrl(token))
      setAccess({ state: 'invited', expiresAt })
    })
  const revoke = () =>
    run(async () => {
      setConfirming(false)
      await online.revokeAccess(client.id)
      setLink(undefined)
      setAccess({ state: 'revoked' })
      toast.success('Danışanın erişimi kapatıldı.')
    })
  const copy = () => run(() => navigator.clipboard.writeText(link!).then(() => toast.success('Bağlantı kopyalandı.')))
  const message = link && `Merhaba, beslenme planınızı ve randevularınızı buradan görebilirsiniz: ${link}`

  return (
    <Card>
      <CardHeader title="Danışan ekranı" description="Danışanınız planını, randevularını ve ölçümlerini telefonundan görür." />
      {error !== undefined && <ErrorState error={error} onRetry={load} />}
      {error === undefined && !access && <LoadingState />}
      {access && error === undefined && (
        <div className="space-y-3 px-5 py-4 text-sm text-slate-700">
          {access.state === 'connected' ? (
            <>
              <p className="break-words">
                Bağlı hesap: <strong>{access.email}</strong>
              </p>
              <p className="text-slate-500">Bu adres danışanınızın değilse erişimi kapatın.</p>
              <Button size="sm" disabled={busy} onClick={() => setConfirming(true)}>
                <UserX aria-hidden className="size-4" />
                Erişimi kapat
              </Button>
            </>
          ) : link ? (
            <>
              <p>Bağlantıyı yalnızca danışanınıza gönderin. Bir kez kullanılır, 7 gün geçerlidir.</p>
              <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs break-all select-all">{link}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="primary" onClick={copy}>
                  <Copy aria-hidden className="size-4" />
                  Kopyala
                </Button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(message!)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-300 px-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 pointer-coarse:h-10"
                >
                  <MessageCircle aria-hidden className="size-4" />
                  WhatsApp’ta aç
                </a>
              </div>
            </>
          ) : (
            <>
              <p>
                {access.state === 'invited'
                  ? `Davet gönderildi, danışan henüz bağlanmadı. Bağlantı ${formatDateTime(access.expiresAt)} tarihine kadar geçerli.`
                  : access.state === 'revoked'
                    ? 'Erişim kapalı. Yeniden davet edebilirsiniz.'
                    : client.archivedAt
                      ? 'Arşivdeki danışan davet edilemez.'
                      : 'Danışanınız henüz davet edilmedi.'}
              </p>
              {!client.archivedAt && (
                <Button size="sm" variant="primary" disabled={busy} onClick={invite}>
                  <Link2 aria-hidden className="size-4" />
                  {access.state === 'invited' ? 'Yeni bağlantı oluştur' : 'Davet et'}
                </Button>
              )}
            </>
          )}
        </div>
      )}
      <ConfirmDialog
        open={confirming}
        title="Erişim kapatılsın mı?"
        description={`${fullName(client)} planını ve randevularını artık göremez. Kayıtlar silinmez.`}
        confirmLabel="Erişimi kapat"
        onCancel={() => setConfirming(false)}
        onConfirm={revoke}
      />
    </Card>
  )
}
