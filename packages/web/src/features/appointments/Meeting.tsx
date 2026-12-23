/** Randevunun görüntülü görüşme bağlantısı: diyetisyenin kendi Google Meet veya Zoom adresi. */
import { Link2, Video } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { TextField } from '../../components/ui/form'
import { useSubmit } from '../../lib/use-submit'

export function JoinMeeting({ url }: { url: string }) {
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md bg-brand-700 px-2.5 text-sm font-semibold text-white hover:bg-brand-800 pointer-coarse:h-10 pointer-coarse:px-3">
      <Video aria-hidden className="size-4" />
      Görüşmeye katıl
    </a>
  )
}

export function MeetingControls({ url, label, onEdit }: { url: string | undefined; label: string; onEdit: () => void }) {
  if (!url) {
    return (
      <Button size="sm" aria-label={`${label} randevusuna görüşme bağlantısı ekle`} onClick={onEdit}>
        <Video aria-hidden className="size-4" />
        Görüntülü yap
      </Button>
    )
  }
  return (
    <span className="flex items-center gap-1">
      <JoinMeeting url={url} />
      <Button variant="ghost" size="sm" aria-label={`${label} görüşme bağlantısını değiştir`} onClick={onEdit}>
        <Link2 aria-hidden className="size-4" />
      </Button>
    </span>
  )
}

type DialogProps = { open: boolean; url: string | null; suggestion: string | null; onSave: (url: string | null) => Promise<void>; onClose: () => void }

export function MeetingDialog({ open, url, ...props }: DialogProps) {
  return <Dialog open={open} onClose={props.onClose} title="Görüntülü görüşme" description="Danışan, randevu saatinden 15 dakika önce katılma düğmesini görür.">{open && <MeetingForm url={url} {...props} />}</Dialog>
}

function MeetingForm({ url, suggestion, onSave, onClose }: Omit<DialogProps, 'open'>) {
  const id = useId()
  const { busy, errors, submit } = useSubmit()
  const [value, setValue] = useState(url ?? suggestion ?? '')

  async function save(next: string | null) {
    if (await submit(() => onSave(next), next ? 'Görüşme bağlantısı kaydedildi.' : 'Görüşme bağlantısı kaldırıldı.')) onClose()
  }
  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    void save(value)
  }
  return (
    <form id={id} onSubmit={handleSubmit} noValidate className="space-y-4">
      <TextField
        label="Google Meet veya Zoom bağlantısı"
        type="url"
        inputMode="url"
        required
        placeholder="https://meet.google.com/…"
        hint={!url && suggestion ? 'Son kullandığınız bağlantı yazıldı; isterseniz değiştirin.' : 'Bağlantıyı Meet veya Zoom’dan kopyalayıp yapıştırın.'}
        value={value}
        error={errors.url}
        onChange={(e) => setValue(e.target.value)}
      />
      <div className="flex flex-wrap justify-end gap-2">
        {url && (
          <Button disabled={busy} onClick={() => save(null)}>
            Bağlantıyı kaldır
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={busy}>
          Kaydet
        </Button>
      </div>
    </form>
  )
}
