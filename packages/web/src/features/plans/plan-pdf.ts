/** Plan belgesini sayfalara böler, her sayfayı süsüyle çizer ve PDF yazar. */
import type { PlanDocument } from '@diyetgo/shared'
import { readDocument } from '../../lib/paint-dom'
import { buildPdf, pageCuts, type PdfPage } from '../../lib/pdf'
import type { PdfTheme } from '../../lib/pdf-themes'
import { BOTTOM_PX, loadContinuation, PAGE_PX, SIDE_PX, TOP_PX } from '../../lib/plan-decor'

/** A4'te yaklaşık 190 dpi; sayfa başına canvas alanı iPhone/iPad sınırının çok altındadır. */
const SCALE = 2

/** Devam sayfasının başlığı ve her sayfanın altlığı; metinler görselde değil burada yazılır ki belgenin yazı tipi kullanılsın. */
function drawPageText(context: CanvasRenderingContext2D, theme: PdfTheme, doc: PlanDocument, continued: string, page: number, total: number) {
  const right = PAGE_PX.width - SIDE_PX
  const text = (value: string, x: number, y: number, style: string, color: string, align: CanvasTextAlign = 'left') => {
    context.font = `${style} "Nunito Sans Variable", system-ui, sans-serif`
    context.fillStyle = color
    context.textAlign = align
    context.fillText(value, x, y, 580)
  }
  if (page > 1) text([doc.clientName, continued && `${continued} (devamı)`].filter(Boolean).join('   ·   '), SIDE_PX, 46, '700 14px', theme.accent)
  const y = PAGE_PX.height - 24
  context.fillStyle = theme.line
  context.fillRect(SIDE_PX, y - 20, right - SIDE_PX, 1)
  text([doc.dietitianName, doc.title].filter(Boolean).join('   ·   '), SIDE_PX, y, '600 12.5px', theme.muted)
  text(`${page} / ${total}`, right, y, '700 12.5px', theme.accent, 'right')
}

export async function renderPdf(node: HTMLElement, theme: PdfTheme, doc: PlanDocument): Promise<Blob> {
  const origin = node.getBoundingClientRect().top
  const find = (selector: string) =>
    [...node.querySelectorAll<HTMLElement>(selector)].map((el) => {
      const rect = el.getBoundingClientRect()
      return { top: rect.top - origin, bottom: rect.bottom - origin, data: el.dataset }
    })
  const blocks = find('[data-pdf-block]')
  const bottoms = blocks.map((b) => b.bottom)
  // Önce öğün sonları, sayfa çok boş kalıyorsa seçenek sonları, o da olmuyorsa satır sonları.
  const levels = [bottoms, find('[data-pdf-line="option"]').map((l) => l.bottom), find('[data-pdf-line]').map((l) => l.bottom)]
  // Son bloktan sonraki boşluk tek başına yeni sayfa açmasın.
  const cuts = pageCuts(levels, Math.max(...bottoms), PAGE_PX.height - TOP_PX - BOTTOM_PX, PAGE_PX.height - BOTTOM_PX)
  const [paint, continuation] = await Promise.all([readDocument(node), loadContinuation(theme)])

  const pages: PdfPage[] = []
  for (const [index, [from, to]] of cuts.entries()) {
    const page = document.createElement('canvas')
    page.width = PAGE_PX.width * SCALE
    page.height = PAGE_PX.height * SCALE
    const context = page.getContext('2d')!
    context.scale(SCALE, SCALE)
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, PAGE_PX.width, PAGE_PX.height)
    const top = index === 0 ? 0 : TOP_PX
    context.save()
    context.translate(0, top)
    paint(context, from, to)
    context.restore()

    // Tablo sayfa kenarında kesildiyse açık kalan üst ve alt kenarı kapatılır.
    const first = blocks.find((b) => b.bottom > from + 1)
    const inside = first !== undefined && first.top < from - 1
    context.fillStyle = theme.line
    const edge = (y: number) => context.fillRect(SIDE_PX, y, PAGE_PX.width - 2 * SIDE_PX, 1)
    if (index > 0 && (inside || first?.data.pdfBlock)) edge(top)
    if (blocks.some((b) => b.top < to - 1 && b.bottom > to + 1)) edge(top + to - from)

    if (index > 0) context.drawImage(continuation, 0, 0, PAGE_PX.width, PAGE_PX.height)
    const continued = inside ? (first.data.pdfName ?? '') : (first?.data.pdfBlock ?? '')
    drawPageText(context, theme, doc, continued, index + 1, cuts.length)
    const blob = await new Promise<Blob | null>((resolve) => page.toBlob(resolve, 'image/jpeg', 0.92))
    if (!blob) throw new Error('Sayfa görseli oluşturulamadı')
    pages.push({ jpeg: new Uint8Array(await blob.arrayBuffer()), width: page.width, height: page.height })
    // Canvas belleği sayfa bitince bırakılır (iPhone/iPad toplam canvas belleğini sınırlar).
    page.width = page.height = 0
  }
  return new Blob([buildPdf(pages)], { type: 'application/pdf' })
}
