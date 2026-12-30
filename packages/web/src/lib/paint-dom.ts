/**
 * Ekranda dizilmiş bir belgeyi canvas'a doğrudan çizer: zemin, kenarlık, görsel, simge ve metin.
 * SVG `foreignObject` ile ekran görüntüsü alınmaz; iPhone/iPad Safari orada web yazı tiplerini
 * yüklemediği için metin yeniden sarılıp üst üste biniyor, önceki sayfanın görüntüsü kalabiliyordu.
 * Burada her satır tarayıcının dizdiği yere yazılır, sonuç önizlemeyle aynıdır.
 *
 * Yalnızca plan belgesinin kullandığı özellikler desteklenir (düz renk, köşe yarıçapı, düz kenarlık);
 * gölge, geçiş, dönüşüm ve saydamlık çizilmez.
 */
type Shape = { left: number; top: number; width: number; height: number }

type Command = { top: number; bottom: number; draw: (context: CanvasRenderingContext2D) => void }

const TRANSPARENT = /^(transparent|rgba\(\d+, \d+, \d+, 0\))$/

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Belge görseli yüklenemedi'))
    image.src = src
  })
}

/** Simgeyi tek başına çizilebilecek bir görsele çevirir; `currentColor` hesaplanmış renkle değişir. */
function svgSource(svg: SVGElement, color: string): string {
  const copy = svg.cloneNode(true) as SVGElement
  copy.removeAttribute('class')
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  const source = new XMLSerializer().serializeToString(copy).replaceAll('currentColor', color)
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`
}

/** Metni sözcüklere böler; eşit genişlikli rakamlar canvas'ta seçilemediği için onlar harf harf yerleştirilir. */
export function textPieces(text: string, byCharacter: boolean): [start: number, end: number][] {
  return [...text.matchAll(byCharacter ? /\S/gu : /\S+/gu)].map((m) => [m.index, m.index + m[0].length])
}

/** Belgeyi bir kez okur; dönen işlev verilen dikey aralığı (`from`–`to`) çizer. */
export async function readDocument(root: HTMLElement): Promise<(context: CanvasRenderingContext2D, from: number, to: number) => void> {
  const origin = root.getBoundingClientRect()
  const commands: Command[] = []
  const images = new Map<string, Promise<HTMLImageElement>>()
  const shape = (r: DOMRect): Shape => ({ left: r.left - origin.left, top: r.top - origin.top, width: r.width, height: r.height })

  async function picture(src: string, box: Shape, clip: Shape | null) {
    if (!images.has(src)) images.set(src, loadImage(src))
    const image = await images.get(src)!
    commands.push({
      top: box.top,
      bottom: box.top + box.height,
      draw: (context) => {
        context.save()
        if (clip) {
          context.beginPath()
          context.rect(clip.left, clip.top, clip.width, clip.height)
          context.clip()
        }
        context.drawImage(image, box.left, box.top, box.width, box.height)
        context.restore()
      },
    })
  }

  function box(style: CSSStyleDeclaration, at: Shape) {
    const { left, top, width, height } = at
    const add = (draw: Command['draw']) => commands.push({ top, bottom: top + height, draw })
    if (!TRANSPARENT.test(style.backgroundColor)) {
      const color = style.backgroundColor
      const radii = [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius].map((r) => parseFloat(r) || 0)
      add((context) => {
        context.fillStyle = color
        context.beginPath()
        context.roundRect(left, top, width, height, radii)
        context.fill()
      })
    }
    const edge = (size: string, line: string, color: string, rect: (w: number) => [number, number, number, number]) => {
      const w = parseFloat(size)
      if (!(w > 0) || line === 'none' || TRANSPARENT.test(color)) return
      add((context) => {
        context.fillStyle = color
        context.fillRect(...rect(w))
      })
    }
    edge(style.borderTopWidth, style.borderTopStyle, style.borderTopColor, (w) => [left, top, width, w])
    edge(style.borderBottomWidth, style.borderBottomStyle, style.borderBottomColor, (w) => [left, top + height - w, width, w])
    edge(style.borderLeftWidth, style.borderLeftStyle, style.borderLeftColor, (w) => [left, top, w, height])
    edge(style.borderRightWidth, style.borderRightStyle, style.borderRightColor, (w) => [left + width - w, top, w, height])
  }

  function text(node: Text, style: CSSStyleDeclaration) {
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    const color = style.color
    const range = document.createRange()
    const measure = (start: number, end: number) => {
      range.setStart(node, start)
      range.setEnd(node, end)
      return [...range.getClientRects()].filter((r) => r.width > 0)
    }
    const tabular = style.fontVariantNumeric.includes('tabular-nums')
    // Satıra sığmayıp ortasından bölünen uzun sözcük harf harf ele alınır.
    const pieces = textPieces(node.data, tabular).flatMap(([start, end]) =>
      measure(start, end).length > 1 ? textPieces(node.data.slice(start, end), true).map(([a, b]): [number, number] => [start + a, start + b]) : [[start, end] as [number, number]],
    )
    // Aynı satırdaki sözcükler tek seferde yazılır ki aralıkları düzgün olsun.
    const lines: { start: number; end: number; top: number }[] = []
    for (const [start, end] of pieces) {
      const top = measure(start, end)[0]?.top
      if (top === undefined) continue
      const last = lines.at(-1)
      if (last && !tabular && Math.abs(last.top - top) < 2) last.end = end
      else lines.push({ start, end, top })
    }
    for (const { start, end } of lines) {
      measure(start, end)
      const at = shape(range.getBoundingClientRect())
      const value = node.data.slice(start, end).replace(/\s+/g, ' ')
      commands.push({
        top: at.top,
        bottom: at.top + at.height,
        draw: (context) => {
          context.font = font
          context.fillStyle = color
          const metrics = context.measureText(value)
          const [up, down] = [metrics.fontBoundingBoxAscent, metrics.fontBoundingBoxDescent]
          // En fazla ayrılan yer kadar geniş yazılır: yazı tipi farklı çıksa bile metin taşmaz.
          context.fillText(value, at.left, at.top + (at.height - up - down) / 2 + up, at.width + 1)
        },
      })
    }
  }

  async function walk(element: Element, clip: Shape | null) {
    const style = getComputedStyle(element)
    if (style.display === 'none') return
    const at = shape(element.getBoundingClientRect())
    if (element instanceof SVGElement) return picture(svgSource(element, style.color), at, clip)
    if (element instanceof HTMLImageElement) return picture(element.src, at, clip)
    box(style, at)
    const inner = style.overflowX === 'hidden' ? at : clip
    for (const child of element.childNodes) {
      if (child instanceof Text) text(child, style)
      else if (child instanceof Element) await walk(child, inner)
    }
  }
  await walk(root, null)

  return (context, from, to) => {
    context.save()
    context.beginPath()
    context.rect(0, 0, origin.width, to - from)
    context.clip()
    context.translate(0, -from)
    context.textAlign = 'left'
    context.textBaseline = 'alphabetic'
    for (const command of commands) if (command.bottom > from && command.top < to) command.draw(context)
    context.restore()
  }
}
