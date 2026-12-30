/**
 * Plan belgesinin meyve çizimleri ve sayfa süsü. Aynı çizimler kapakta, devam sayfalarının köşesinde ve
 * tema seçme düğmelerinde kullanılır. SVG metni web yazı tiplerini göremediği için yazı içermez.
 */
import { type Fruit, type PdfTheme } from './pdf-themes'

export const PAGE_PX = { width: 794, height: 1123 } as const
export const COVER_PX = 212
/** Devam sayfalarında içeriğin üstünde ve her sayfada altında kalan boşluk. */
export const TOP_PX = 74
export const BOTTOM_PX = 58
export const SIDE_PX = 48

const range = (n: number) => Array.from({ length: n }, (_, i) => i)
const circle = (x: number, y: number, r: number, fill: string, rest = '') => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${rest}/>`
const point = (angle: number, r: number) => `${(Math.sin(angle) * r).toFixed(1)} ${(-Math.cos(angle) * r).toFixed(1)}`

/** Yarıçapı 100 olan, merkezi 0,0'daki kesilmiş meyveler. */
const FRUITS: Record<Fruit, () => string> = {
  orange: () => {
    const step = (Math.PI * 2) / 10
    const segment = (i: number) => {
      const [a, b, mid] = [i * step + 0.06, (i + 1) * step - 0.06, (i + 0.5) * step]
      return (
        `<path d="M ${point(mid, 13)} L ${point(a, 76)} Q ${point(mid, 90)} ${point(b, 76)} Z" fill="#ff9d2e" stroke="#ff9d2e" stroke-width="7" stroke-linejoin="round"/>` +
        `<path d="M ${point(mid - 0.08, 38)} L ${point(mid - 0.12, 64)} M ${point(mid + 0.12, 50)} L ${point(mid + 0.14, 70)}" stroke="#ffc674" stroke-width="4" stroke-linecap="round"/>`
      )
    }
    return circle(0, 0, 100, '#f47b14') + circle(0, 0, 92, '#ffedd2') + range(10).map(segment).join('')
  },
  pomegranate: () => {
    const chamber = (i: number) => {
      const seeds = [[-13, 66], [13, 66], [0, 48], [-22, 50], [22, 50], [0, 78], [-7, 32], [9, 33]] as const
      return `<g transform="rotate(${i * 60})">${seeds
        .map(([x, y], n) => `<g transform="translate(${x} ${-y}) rotate(${x * 1.4})"><ellipse rx="8.6" ry="11" fill="${n % 3 === 0 ? '#e8315c' : n % 3 === 1 ? '#c9163f' : '#f2557a'}"/><ellipse cx="-2.6" cy="-4" rx="2" ry="3.4" fill="#ffffff" opacity="0.65"/></g>`)
        .join('')}</g>`
    }
    const crown = `<path d="M-24 -90 L-34 -128 L-13 -112 L0 -134 L13 -112 L34 -128 L24 -90 Z" fill="#d3234c" stroke="#d3234c" stroke-width="5" stroke-linejoin="round"/>`
    return crown + circle(0, 0, 100, '#d3234c') + circle(0, 0, 91, '#ffeedd') + range(6).map(chamber).join('') + circle(0, 0, 15, '#ffe0c2')
  },
  fig: () => {
    const body = (scale: number, fill: string) => `<path transform="scale(${scale})" d="M0 -118 C10 -84 92 -52 92 24 C92 74 50 100 0 100 C-50 100 -92 74 -92 24 C-92 -52 -10 -84 0 -118 Z" fill="${fill}"/>`
    const seeds = range(46).map((i) => {
      const angle = i * 2.4
      const r = 9 + Math.sqrt(i) * 8.3
      return `<ellipse cx="${(Math.sin(angle) * r).toFixed(1)}" cy="${(16 - Math.cos(angle) * r).toFixed(1)}" rx="2.6" ry="4.4" transform="rotate(${((angle * 180) / Math.PI).toFixed(0)} ${(Math.sin(angle) * r).toFixed(1)} ${(16 - Math.cos(angle) * r).toFixed(1)})" fill="#ffe3a3"/>`
    })
    return `<path d="M-6 -104 L-4 -136 L9 -138 L7 -104 Z" fill="#8aa659"/>${body(1, '#7f45a6')}${body(0.9, '#f3e9c9')}${body(0.76, '#dd5a80')}${circle(0, 18, 30, '#b93762', 'opacity="0.55"')}${seeds.join('')}`
  },
  avocado: () => {
    const body = (scale: number, fill: string) => `<path transform="scale(${scale})" d="M0 -124 C34 -124 40 -70 62 -32 C104 40 62 100 0 100 C-62 100 -104 40 -62 -32 C-40 -70 -34 -124 0 -124 Z" fill="${fill}"/>`
    return body(1, '#5c8a34') + body(0.92, '#a9ce5a') + body(0.8, '#eaf0a6') + circle(0, 30, 41, '#6e4021') + circle(0, 28, 37, '#8d5630') + `<path d="M-23 20 C-20 5 -8 -1 3 0" stroke="#c99468" stroke-width="7" stroke-linecap="round" fill="none"/>`
  },
  blueberry: () => {
    const berry = (x: number, y: number, r: number, fill: string) =>
      `<g transform="translate(${x} ${y}) scale(${r / 50})">${circle(0, 0, 50, fill)}<path d="M-39 -10 A40 40 0 0 1 -10 -39" stroke="#c3d6fb" stroke-width="7" stroke-linecap="round" fill="none"/>` +
      `<path d="${range(10).map((i) => `${i ? 'L' : 'M'} ${point((i * Math.PI) / 5, i % 2 ? 11 : 23)}`).join(' ')} Z" transform="translate(9 7)" fill="#22376f" stroke="#22376f" stroke-width="5" stroke-linejoin="round"/></g>`
    const leaf = `<path d="M-6 -48 C-46 -104 -94 -96 -112 -84 C-92 -52 -54 -34 -6 -48 Z" fill="#7fae5b"/><path d="M-14 -51 C-48 -74 -76 -82 -102 -83" stroke="#dcefc6" stroke-width="3" fill="none"/>`
    return leaf + berry(38, -36, 48, '#5f86d6') + berry(-42, 6, 52, '#4a70c4') + berry(34, 50, 50, '#6d93e0')
  },
}

const fruit = (theme: PdfTheme, x: number, y: number, r: number, rotate: number) => `<g transform="translate(${x} ${y}) rotate(${rotate}) scale(${r / 100})">${FRUITS[theme.fruit]()}</g>`
const svg = (width: number, height: number, body: string, viewBox = `0 0 ${width} ${height}`) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}">${body}</svg>`
const dataUrl = (source: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`

/** Kapağın sağındaki meyveler; bandın kenarlarından taşar. */
export const COVER_ART_PX = 330
/** Kapaktan uzundur: başlık uzayınca kapak büyür, meyveler yarıda kesilmez (fazlasını kapak gizler). */
export const COVER_ART_HEIGHT_PX = 320
export const coverSvg = (theme: PdfTheme) =>
  svg(COVER_ART_PX, COVER_ART_HEIGHT_PX, fruit(theme, 236, 82, 114, 18) + fruit(theme, 90, 170, 48, -24) + fruit(theme, 318, 208, 40, 40))
export const coverUrl = (theme: PdfTheme) => dataUrl(coverSvg(theme))

export const fruitUrl = (theme: PdfTheme) => dataUrl(svg(40, 40, FRUITS[theme.fruit](), '-140 -140 280 280'))

/** Devam sayfasının üst bandı ve köşedeki meyvesi. */
export const continuationSvg = (theme: PdfTheme) =>
  svg(PAGE_PX.width, PAGE_PX.height, `<rect width="${PAGE_PX.width}" height="12" fill="${theme.deep}"/>${fruit(theme, PAGE_PX.width - 34, 18, 46, 18)}`)

export function loadContinuation(theme: PdfTheme): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Sayfa süsü yüklenemedi'))
    image.src = dataUrl(continuationSvg(theme))
  })
}
