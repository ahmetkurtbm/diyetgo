/**
 * Planı PDF olarak indirir veya Canva'ya yapıştırmak için kopyalar. Elle yazılan metin
 * dışa aktarılırken düzeltilir (bkz. `correctMealText`); kayıtlı veri değişmez.
 */
import { planDocumentToHtml, planDocumentToText, type Client, type Food, type MealPlan, type MealType, type PlanDocument, type PlanMeal, type PlanMealItem } from '@diyetgo/shared'
import { ClipboardCopy, FileDown } from 'lucide-react'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { TextField } from '../../components/ui/form'
import { useToast } from '../../components/ui/toast-context'
import { useAccount } from '../../components/layout/account-context'
import { saveBlob, slug } from '../../lib/files'
import { today } from '../../lib/format'
import { buildPdf, pageCuts, renderScale, type PdfPage } from '../../lib/pdf'
import { PDF_THEMES, themeById, type PdfTheme } from '../../lib/pdf-themes'
import { BOTTOM_PX, fruitUrl, loadContinuation, PAGE_PX, SIDE_PX, TOP_PX } from '../../lib/plan-decor'
import { buildPlanDocument } from './plan-document'
import { PlanDocumentView } from './PlanDocumentView'

const MAX_SCALE = 2
const NAME_KEY = 'diyetgo:dietitian-name'
const THEME_KEY = 'diyetgo:pdf-theme'
const MACROS_KEY = 'diyetgo:pdf-macros'

function savedTheme(): PdfTheme {
  try {
    return themeById(localStorage.getItem(THEME_KEY))
  } catch {
    return themeById(null)
  }
}

function savedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

function savedMacros(): boolean {
  try {
    return localStorage.getItem(MACROS_KEY) === '1'
  } catch {
    return false
  }
}

/** Devam sayfasının başlığı ve her sayfanın altlığı; metinler görselde değil burada yazılır ki belgenin yazı tipi kullanılsın. */
function drawPageText(context: CanvasRenderingContext2D, theme: PdfTheme, doc: PlanDocument, continued: string, page: number, total: number) {
  const right = PAGE_PX.width - SIDE_PX
  const text = (value: string, x: number, y: number, style: string, color: string, align: CanvasTextAlign = 'left') => {
    context.font = `${style} "Nunito Sans Variable", system-ui, sans-serif`
    context.fillStyle = color
    context.textAlign = align
    context.fillText(value, x, y, 520)
  }
  if (page > 1) text([doc.clientName, continued && `${continued} (devamı)`].filter(Boolean).join('   ·   '), SIDE_PX, 46, '700 14px', theme.accent)
  const y = PAGE_PX.height - 24
  context.fillStyle = theme.line
  context.fillRect(SIDE_PX, y - 20, right - SIDE_PX, 1)
  text([doc.dietitianName, doc.title].filter(Boolean).join('   ·   '), SIDE_PX, y, '600 12.5px', theme.muted)
  text(`${page} / ${total}`, right, y, '700 12.5px', theme.accent, 'right')
}

/**
 * Belgeyi bloklara göre sayfalara böler, her sayfayı ayrı çizip süsünü ekler ve PDF yazar.
 * Tüm belge tek görsele çizilmediği için uzun planlarda da ölçek düşmez.
 */
async function renderPdf(node: HTMLElement, theme: PdfTheme, doc: PlanDocument): Promise<Blob> {
  // Kütüphane yalnızca çıktı üretilirken yüklenir; ana paket büyümez.
  const { domToCanvas } = await import('modern-screenshot')
  const top = node.getBoundingClientRect().top
  const blocks = [...node.querySelectorAll<HTMLElement>('[data-pdf-block]')].map((el) => ({ bottom: el.getBoundingClientRect().bottom - top, heading: el.dataset.pdfBlock ?? '' }))
  const bottoms = blocks.map((b) => b.bottom)
  // Son bloktan sonraki boşluk tek başına yeni sayfa açmasın.
  const cuts = pageCuts(bottoms, Math.max(...bottoms), PAGE_PX.height - TOP_PX - BOTTOM_PX, PAGE_PX.height - BOTTOM_PX)
  const continuation = await loadContinuation(theme)

  // Sayfa dilimi kadar yükseklikte, taşması gizli bir pencere; belgenin kopyası içinde yukarı kaydırılır.
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.style.cssText = 'position:fixed;left:-10000px;top:0'
  const slice = document.createElement('div')
  slice.style.cssText = `width:${PAGE_PX.width}px;overflow:hidden`
  const copy = node.cloneNode(true) as HTMLElement
  slice.append(copy)
  host.append(slice)
  document.body.append(host)

  const pages: PdfPage[] = []
  try {
    for (const [index, [from, to]] of cuts.entries()) {
      slice.style.height = `${to - from}px`
      copy.style.marginTop = `${-from}px`
      const scale = renderScale(PAGE_PX.width, to - from, MAX_SCALE)
      const source = await domToCanvas(slice, { scale, backgroundColor: null })
      const page = document.createElement('canvas')
      page.width = Math.round(PAGE_PX.width * scale)
      page.height = Math.round(PAGE_PX.height * scale)
      const context = page.getContext('2d')!
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, page.width, page.height)
      context.drawImage(source, 0, (index === 0 ? 0 : TOP_PX) * scale)
      if (index > 0) context.drawImage(continuation, 0, 0, page.width, page.height)
      context.scale(scale, scale)
      drawPageText(context, theme, doc, blocks.find((b) => b.bottom > from + 1)?.heading ?? '', index + 1, cuts.length)
      const blob = await new Promise<Blob | null>((resolve) => page.toBlob(resolve, 'image/jpeg', 0.92))
      if (!blob) throw new Error('Sayfa görseli oluşturulamadı')
      pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: page.width, height: page.height })
      // Canvas belleği sayfa bitince bırakılır (iPhone/iPad toplam canvas belleğini sınırlar).
      source.width = source.height = page.width = page.height = 0
    }
  } finally {
    host.remove()
  }
  return new Blob([buildPdf(pages)], { type: 'application/pdf' })
}

type Props = {
  open: boolean
  plan: MealPlan
  client: Client
  meals: PlanMeal[]
  items: PlanMealItem[]
  /** Tarif değerleri malzemelerinden hesaplanmış besinler. */
  foodsById: ReadonlyMap<string, Food>
  mealTypes: MealType[]
  onClose: () => void
}

const emptyMessages: Record<MealPlan['kind'], string> = {
  daily: 'Henüz besin eklenmiş öğün yok. Önce günlerin öğünlerini doldurun.',
  options: 'Henüz besin eklenmiş seçenek yok. Önce öğün seçeneklerini doldurun.',
  text: 'Henüz yazılmış öğün yok. Önce günlerin menüsünü yazıp kaydedin.',
}

function Checkbox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm text-slate-700 pointer-coarse:min-h-11">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-4 accent-brand-600" />
      {label}
    </label>
  )
}

export function PlanExportDialog({ open, plan, client, meals, items, foodsById, mealTypes, onClose }: Props) {
  const toast = useToast()
  const account = useAccount()
  const captureRef = useRef<HTMLDivElement>(null)
  const [name, setName] = useState(() => account?.name ?? savedName())
  const [busy, setBusy] = useState(false)
  const [theme, setTheme] = useState(savedTheme)
  const [macros, setMacros] = useState(savedMacros)
  // Plan ve öğün notları diyetisyenin iç notu olabilir; her seferinde açıkça seçilir.
  const [notes, setNotes] = useState(false)
  // Önizleme pencerenin genişliğine sığar; telefonda küçülür.
  const zoom = Math.min(0.8, (Math.min(672, window.innerWidth - 32) - 44) / PAGE_PX.width)

  const doc = buildPlanDocument(plan, client, meals, mealTypes, name, { items, foodsById, macros, notes })
  const empty = doc.days.length === 0

  function close() {
    setNotes(false)
    onClose()
  }

  function toggleMacros(checked: boolean) {
    setMacros(checked)
    try {
      localStorage.setItem(MACROS_KEY, checked ? '1' : '0')
    } catch {
      // Kaydedilemese de seçim bu oturumda geçerlidir.
    }
  }

  function rememberName() {
    try {
      localStorage.setItem(NAME_KEY, name.trim())
      localStorage.setItem(THEME_KEY, theme.id)
    } catch {
      // Kaydedilemese de çıktı alınabilir.
    }
  }

  async function download() {
    if (!captureRef.current) return
    setBusy(true)
    try {
      rememberName()
      await document.fonts?.ready
      saveBlob(await renderPdf(captureRef.current, theme, doc), `diyetgo-plan-${slug(client.firstName)}-${today()}.pdf`)
      toast.success('PDF indirildi.')
    } catch {
      toast.error('PDF oluşturulamadı. Lütfen tekrar deneyin.')
    } finally {
      setBusy(false)
    }
  }

  async function copy(rich: boolean) {
    try {
      rememberName()
      const text = planDocumentToText(doc)
      if (rich && typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([planDocumentToHtml(doc)], { type: 'text/html' }) })])
      } else {
        await navigator.clipboard.writeText(text)
      }
      toast.success(rich ? 'Biçimli metin kopyalandı.' : "Kopyalandı; Canva'da yapıştırabilirsiniz.")
    } catch {
      toast.error('Kopyalanamadı. Tarayıcı panoya erişime izin vermiyor olabilir.')
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      size="lg"
      title="PDF ve Canva"
      description={
        plan.kind === 'text'
          ? 'Yazdıklarınız düzeltilip öğün sırasına göre, danışan adı ve tarihle şık bir belgeye dönüşür.'
          : 'Plandaki öğünler miktarlarıyla, danışan adı ve tarihle şık bir belgeye dönüşür.'
      }
      footer={
        <>
          <Button onClick={close}>Kapat</Button>
          <Button disabled={empty} onClick={() => void copy(true)}>
            <ClipboardCopy aria-hidden className="size-4" />
            Biçimli kopyala
          </Button>
          <Button disabled={empty} onClick={() => void copy(false)}>
            <ClipboardCopy aria-hidden className="size-4" />
            Canva için kopyala
          </Button>
          <Button variant="primary" disabled={empty || busy} onClick={() => void download()}>
            <FileDown aria-hidden className="size-4" />
            {busy ? 'Hazırlanıyor…' : 'PDF indir'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <TextField label="Diyetisyen adı" autoComplete="name" hint="Belgede görünür; bu tarayıcıda hatırlanır." value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-slate-700">Tasarım</legend>
          <div className="flex flex-wrap gap-2">
            {PDF_THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={t.id === theme.id}
                onClick={() => setTheme(t)}
                className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm pointer-coarse:min-h-11 ${t.id === theme.id ? 'border-brand-600 bg-brand-50 text-brand-800 ring-2 ring-brand-600/30' : 'border-slate-300 bg-surface text-slate-700 hover:border-slate-400'}`}
              >
                <img alt="" src={fruitUrl(t)} className="size-6" />
                {t.name}
              </button>
            ))}
          </div>
        </fieldset>
        {plan.kind !== 'text' && (
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <Checkbox label="Enerji ve makroları göster" checked={macros} onChange={toggleMacros} />
            {(plan.notes || meals.some((meal) => meal.notes)) && <Checkbox label="Notları ekle" checked={notes} onChange={setNotes} />}
          </div>
        )}
        {empty ? (
          <p className="rounded-md bg-slate-50 p-4 text-sm text-slate-600">{emptyMessages[plan.kind]}</p>
        ) : (
          <div className="overflow-hidden rounded-md border border-slate-200">
            <div aria-label="Belge önizlemesi" style={{ zoom }}>
              <PlanDocumentView doc={doc} theme={theme} />
            </div>
          </div>
        )}
      </div>
      {/* PDF bu gizli kopyadan üretilir: ölçek ve kaydırmadan etkilenmez. */}
      {open &&
        !empty &&
        createPortal(
          <div aria-hidden style={{ position: 'fixed', left: -10000, top: 0 }}>
            <PlanDocumentView ref={captureRef} doc={doc} theme={theme} />
          </div>,
          document.body,
        )}
    </Dialog>
  )
}
