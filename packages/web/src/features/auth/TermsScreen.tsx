/** Kullanım şartlarının güncel sürümü onaylanmadan uygulama açılmaz (yalnızca API modunda). */
import { useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { Card } from '../../components/ui/layout'
import { errorMessage } from '../../lib/errors'
import { legalDocuments, type LegalDocument } from '../legal/legal-content'
import { LegalText } from '../legal/LegalText'

const consents = [
  { slug: 'kullanim-sartlari', label: 'Kullanım şartlarını kabul ediyorum.', read: 'Kullanım şartlarını oku' },
  { slug: 'kvkk', label: 'Aydınlatma metnini okudum.', read: 'Aydınlatma metnini oku' },
] as const

export function TermsScreen({ onAccept, onSignOut }: { onAccept: () => Promise<void>; onSignOut: (() => void) | null }) {
  const [checked, setChecked] = useState<Partial<Record<LegalDocument['slug'], boolean>>>({})
  const [reading, setReading] = useState<LegalDocument>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const ready = consents.every(({ slug }) => checked[slug])

  async function accept() {
    setBusy(true)
    setError(undefined)
    try {
      await onAccept()
    } catch (reason) {
      setError(errorMessage(reason))
      setBusy(false)
    }
  }

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-10">
      <Card className="space-y-4 p-5">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Devam etmeden önce</h1>
          <p className="mt-1 text-sm text-slate-500">Diyetgo’yu kullanmak için aşağıdaki metinleri okuyup onaylayın.</p>
        </div>
        {consents.map(({ slug, label, read }) => (
          <div key={slug} className="rounded-md border border-slate-200 p-3">
            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input
                type="checkbox"
                checked={checked[slug] ?? false}
                onChange={(e) => setChecked({ ...checked, [slug]: e.target.checked })}
                className="mt-0.5 size-4 rounded border-slate-300 accent-brand-700"
              />
              {label}
            </label>
            <Button variant="ghost" size="sm" className="mt-1 text-brand-700" onClick={() => setReading(legalDocuments.find((d) => d.slug === slug))}>
              {read}
            </Button>
          </div>
        ))}
        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {onSignOut && (
            <Button onClick={onSignOut} disabled={busy}>
              Çıkış yap
            </Button>
          )}
          <Button variant="primary" disabled={!ready || busy} onClick={() => void accept()}>
            Devam et
          </Button>
        </div>
      </Card>
      <Dialog open={reading !== undefined} onClose={() => setReading(undefined)} title={reading?.title ?? ''} size="lg">
        {reading && <LegalText sections={reading.sections} />}
      </Dialog>
    </main>
  )
}
