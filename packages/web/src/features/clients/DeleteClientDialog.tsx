/**
 * Danışan silme penceresi. Kaydı olmayan danışan doğrudan silinir; kayıtlarıyla birlikte kalıcı silme
 * ikinci adımda ad soyad yazılarak onaylanır.
 */
import type { Client } from '@diyetgo/shared'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { TextField } from '../../components/ui/form'
import { useToast } from '../../components/ui/toast-context'
import { useRepositories } from '../../data/context'
import { errorMessage } from '../../lib/errors'
import { fullName } from '../../lib/labels'

const normalize = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR')

export function DeleteClientDialog({ open, client, onClose }: { open: boolean; client: Client; onClose: () => void }) {
  const repositories = useRepositories()
  const toast = useToast()
  const navigate = useNavigate()
  const [erasing, setErasing] = useState(false)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const name = fullName(client)

  function close() {
    if (busy) return
    setErasing(false)
    setTyped('')
    setError(undefined)
    onClose()
  }

  async function remove() {
    close()
    try {
      await repositories.clients.remove(client.id)
      toast.success('Danışan silindi.')
      navigate('/clients')
    } catch (reason) {
      toast.error(errorMessage(reason))
    }
  }

  async function erase() {
    if (normalize(typed) !== normalize(name)) return setError('Adı soyadı aynen yazın')
    setBusy(true)
    setError(undefined)
    try {
      await repositories.clients.erase(client.id)
      toast.success('Danışan ve bütün kayıtları silindi.')
      // Pencere açıkken sayfa değişir; pencerenin geçmiş kaydının yerine liste gelir.
      navigate('/clients', { replace: true })
    } catch (reason) {
      setError(errorMessage(reason))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      size="sm"
      title={erasing ? 'Kalıcı olarak silinsin mi?' : 'Danışan silinsin mi?'}
      description={
        erasing
          ? `${name} ve bütün kayıtları (ölçümler, planlar, randevular, hedefler, sağlık bilgileri ve öneriler) kalıcı olarak silinir. Bu işlem geri alınamaz. Kayıtları saklamak istiyorsanız silmek yerine arşivleyin.`
          : 'Danışan kalıcı olarak silinir. Ölçüm, plan, randevu veya hedef kaydı varsa “Sil” ile silinemez; bunun yerine arşivleyebilirsiniz.'
      }
      footer={
        <>
          <Button onClick={close} disabled={busy}>
            Vazgeç
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => void (erasing ? erase() : remove())}>
            {erasing ? 'Kalıcı olarak sil' : 'Sil'}
          </Button>
        </>
      }
    >
      {erasing ? (
        <TextField label={`Onaylamak için adını ve soyadını yazın: ${name}`} autoComplete="off" value={typed} error={error} onChange={(e) => setTyped(e.target.value)} />
      ) : (
        <Button variant="ghost" size="sm" className="text-red-600" onClick={() => setErasing(true)}>
          Bütün kayıtlarıyla kalıcı olarak sil
        </Button>
      )}
    </Dialog>
  )
}
