/**
 * PDF temaları: her birinin kendi meyvesi ve renkleri vardır. Renkler belgenin kendi içinde sabittir
 * (uygulamanın açık/koyu temasından etkilenmez). `id` tarayıcıda hatırlanan seçimdir, değiştirilmez.
 */
export type Fruit = 'pomegranate' | 'fig' | 'avocado' | 'orange' | 'blueberry'

export type PdfTheme = {
  id: string
  name: string
  fruit: Fruit
  /** Kapak bandı ve gün toplamı zemini; üstüne beyaz yazılır. */
  deep: string
  /** Kapaktaki ikincil yazılar. */
  onDeep: string
  ink: string
  muted: string
  accent: string
  /** Gün başlığı bandı. */
  band: string
  /** Öğün adı sütunu. */
  soft: string
  line: string
}

export const PDF_THEMES: readonly PdfTheme[] = [
  { id: 'pembe', name: 'Nar', fruit: 'pomegranate', deep: '#8a1538', onDeep: '#ffd9e0', ink: '#33151d', muted: '#7d5a64', accent: '#b01c46', band: '#f9cfd9', soft: '#fdf0f3', line: '#efcdd5' },
  { id: 'lavanta', name: 'İncir', fruit: 'fig', deep: '#4b2466', onDeep: '#ead9f5', ink: '#28183a', muted: '#6b5a7a', accent: '#75399a', band: '#e2d0ef', soft: '#f7f1fb', line: '#dccbe8' },
  { id: 'nane', name: 'Avokado', fruit: 'avocado', deep: '#2f4f1f', onDeep: '#e0efc8', ink: '#1c2b14', muted: '#58694c', accent: '#47752a', band: '#d2e6b5', soft: '#f3f8ea', line: '#cddfb8' },
  { id: 'seftali', name: 'Portakal', fruit: 'orange', deep: '#a83f0b', onDeep: '#ffe3c4', ink: '#38200f', muted: '#7a5f4c', accent: '#b84a0c', band: '#ffd6a6', soft: '#fff5e8', line: '#f3d2ab' },
  { id: 'mavi', name: 'Yaban mersini', fruit: 'blueberry', deep: '#1f3a78', onDeep: '#d5e2fa', ink: '#16233f', muted: '#54648a', accent: '#2c59a8', band: '#c8daf7', soft: '#f0f5fd', line: '#c5d5ee' },
]

export const DEFAULT_THEME = PDF_THEMES[0]!

export const themeById = (id: string | null | undefined): PdfTheme => PDF_THEMES.find((t) => t.id === id) ?? DEFAULT_THEME
