/** Yasal metin sayfası. Uygulama menüsü olmadan çizilir ki metin tek başına okunup yazdırılabilsin. */
import { ArrowLeft, Printer } from 'lucide-react'
import { Link, useParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { formatDate } from '../../lib/format'
import { NotFoundPage } from '../placeholder/NotFoundPage'
import { legalDocuments, operator } from './legal-content'
import { LegalText } from './LegalText'

export function LegalPage() {
  const { slug } = useParams()
  const page = operator ? legalDocuments.find((d) => d.slug === slug) : undefined

  if (!page) {
    return (
      <main className="mx-auto w-full max-w-3xl px-4 py-6">
        <NotFoundPage />
      </main>
    )
  }

  return (
    // Koyu temada da açık renkler: kâğıda okunaklı basılır.
    <div className="theme-light min-h-svh bg-surface text-slate-900">
      <main className="mx-auto w-full max-w-2xl px-4 py-6 sm:px-6 lg:py-10">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <Link to="/settings" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
            <ArrowLeft aria-hidden className="size-4" />
            Ayarlar
          </Link>
          <Button onClick={() => window.print()}>
            <Printer aria-hidden className="size-4" />
            Yazdır
          </Button>
        </div>
        <header className="mb-6">
          <h1 className="text-2xl leading-tight font-semibold text-slate-900">{page.title}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {page.summary} Son güncelleme: {formatDate(page.updatedOn)}.
          </p>
        </header>
        <LegalText sections={page.sections} />
      </main>
    </div>
  )
}
