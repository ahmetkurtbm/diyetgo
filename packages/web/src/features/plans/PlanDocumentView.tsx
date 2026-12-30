/**
 * Planın PDF/önizleme görünümü: A4 genişliğinde, temaya göre renkli belge.
 * Boyutlar piksel olarak sabittir (A4 = 794 px genişlik) ki PDF çıktısı ekrana göre değişmesin.
 * `data-pdf-block` işaretli öğeler sayfa kesilirken bölünmez (bkz. `pageCuts`); değeri, sayfa bu bloğun
 * önünden kesilirse üstte yazılacak gün başlığıdır (günün ilk bloğunda boştur). Sayfaya sığmayan uzun
 * öğün `data-pdf-line` satırlarından bölünür ("option": bir seçeneğin son satırı); devamında `data-pdf-name` yazılır.
 */
import { foldTurkish, recommendationIcon, type PlanDocument, type PlanDocumentMeal, type RecommendationIcon } from '@diyetgo/shared'
import { Apple, Bean, Carrot, Coffee, Fish, GlassWater, Leaf, Salad, Soup, Utensils, type LucideIcon } from 'lucide-react'
import { forwardRef, type CSSProperties } from 'react'
import { type PdfTheme } from '../../lib/pdf-themes'
import { COVER_ART_HEIGHT_PX, COVER_ART_PX, COVER_PX, coverUrl, PAGE_PX, SIDE_PX } from '../../lib/plan-decor'

const RECOMMENDATION_ICONS: Record<RecommendationIcon, LucideIcon> = { water: GlassWater, fish: Fish, vegetable: Carrot, legume: Bean, flower: Leaf }

function mealIcon(name: string): LucideIcon {
  const text = foldTurkish(name)
  if (/kahvalti/.test(text)) return Coffee
  if (/ara|atistirma/.test(text)) return Apple
  if (/ogle/.test(text)) return Salad
  if (/aksam/.test(text)) return Soup
  return Utensils
}

/** "2. Seçenek" gibi bir başlık satırı. */
const isOptionTitle = (line: string | undefined) => line !== undefined && /^\d+\s*[.)]?\s*secenek/.test(foldTurkish(line))

/** Satırdan sonra sayfa bölünebilir mi: seçenek başlığı altındakilerden ayrılmaz. */
function breakAfter(lines: readonly string[], i: number): string | undefined {
  if (isOptionTitle(lines[i])) return undefined
  return isOptionTitle(lines[i + 1]) ? 'option' : 'line'
}

/** "Kahvaltı · 08:00" gibi başlıkları iki parçaya ayırır. */
function split(heading: string): [string, string] {
  const at = heading.indexOf(' · ')
  return at < 0 ? [heading, ''] : [heading.slice(0, at), heading.slice(at + 3)]
}

const display: CSSProperties = { fontFamily: 'var(--font-display)', fontWeight: 600 }
const numeric: CSSProperties = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }

function Badge({ icon: Icon, theme }: { icon: LucideIcon; theme: PdfTheme }) {
  return (
    <span aria-hidden style={{ flex: 'none', width: 30, height: 30, borderRadius: 999, background: theme.accent, color: '#ffffff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
      <Icon width={17} height={17} strokeWidth={2} />
    </span>
  )
}

function Heading({ text, icon, theme }: { text: string; icon?: LucideIcon; theme: PdfTheme }) {
  const [main, rest] = split(text)
  return (
    <div style={{ paddingTop: 20 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, background: theme.band, borderRadius: '10px 10px 0 0', padding: '9px 16px', color: theme.deep }}>
        {icon && <Badge icon={icon} theme={theme} />}
        <h2 style={{ ...display, margin: 0, fontSize: 21, lineHeight: 1.25, color: theme.deep }}>{main}</h2>
        {rest && <span style={{ marginLeft: 'auto', fontSize: 14, fontWeight: 700 }}>{rest}</span>}
      </div>
    </div>
  )
}

function Totals({ text, theme, strong }: { text: string; theme: PdfTheme; strong?: boolean }) {
  const at = text.indexOf(': ')
  const [label, parts] = [text.slice(0, at), text.slice(at + 2).split(' · ')]
  return (
    <p
      style={{
        ...numeric,
        whiteSpace: 'normal',
        margin: strong ? 0 : '8px 0 0',
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        gap: '2px 16px',
        fontSize: strong ? 14 : 12.5,
        fontWeight: 700,
        ...(strong ? { background: theme.deep, color: '#ffffff', padding: '9px 16px', borderRadius: '0 0 10px 10px' } : { color: theme.accent }),
      }}
    >
      <span>{label}</span>
      {parts.map((part) => (
        <span key={part}>{part}</span>
      ))}
    </p>
  )
}

function Meal({ meal, icon, theme }: { meal: PlanDocumentMeal; icon?: LucideIcon; theme: PdfTheme }) {
  const [name, time] = split(meal.name)
  const Icon = icon
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '168px 1fr', border: `1px solid ${theme.line}`, borderTop: 0, background: '#ffffff' }}>
      <div style={{ background: theme.soft, padding: '12px 14px', display: 'flex', gap: 10 }}>
        {Icon && <Badge icon={Icon} theme={theme} />}
        <div style={{ minWidth: 0, paddingTop: Icon ? 3 : 0 }}>
          <h3 style={{ margin: 0, fontSize: 15.5, lineHeight: 1.3, fontWeight: 800, color: theme.accent }}>{name}</h3>
          {time && <p style={{ ...numeric, margin: 0, fontSize: 13.5, fontWeight: 600, color: theme.muted }}>{time}</p>}
        </div>
      </div>
      <div style={{ padding: '7px 16px' }}>
        <ul style={{ margin: 0, padding: 0, listStyle: 'none' }}>
          {meal.rows
            ? meal.rows.map((row, i) => (
                <li key={i} data-pdf-line="line" style={{ display: 'flex', alignItems: 'baseline', gap: 14, padding: '3px 0', borderTop: i ? `1px solid ${theme.line}` : 0 }}>
                  <span style={{ flex: 1, minWidth: 0 }}>{row.name}</span>
                  <span style={{ ...numeric, whiteSpace: 'normal', textAlign: 'right', maxWidth: 190, fontWeight: 800 }}>{row.portion ?? row.amount}</span>
                  <span style={{ ...numeric, width: 62, textAlign: 'right', fontSize: 13, color: theme.muted }}>{row.portion ? row.amount : ''}</span>
                </li>
              ))
            : meal.lines.map((line, i) => (
                <li key={i} data-pdf-line={breakAfter(meal.lines, i)} style={{ padding: '3px 0', borderTop: i ? `1px solid ${theme.line}` : 0 }}>
                  {line}
                </li>
              ))}
        </ul>
        {meal.note && (
          <p style={{ margin: '6px 0 0', padding: '6px 10px', borderRadius: 6, background: theme.soft, fontSize: 13.5, color: theme.ink }}>
            <b>Not: </b>
            {meal.note.map((line, i) => (
              <span key={i} style={{ display: i ? 'block' : 'inline' }}>
                {line}
              </span>
            ))}
          </p>
        )}
        {meal.totals && <Totals text={meal.totals} theme={theme} />}
      </div>
    </div>
  )
}

function Fact({ label, value, theme }: { label: string; value: string; theme: PdfTheme }) {
  return (
    <div>
      <dt style={{ fontSize: 12.5, color: theme.onDeep }}>{label}</dt>
      <dd style={{ margin: 0, fontSize: 15.5, fontWeight: 700 }}>{value}</dd>
    </div>
  )
}

function Cover({ doc, theme }: { doc: PlanDocument; theme: PdfTheme }) {
  return (
    <div
      data-pdf-block=""
      style={{
        position: 'relative',
        boxSizing: 'border-box',
        minHeight: COVER_PX,
        padding: `28px ${COVER_ART_PX - 6}px 22px ${SIDE_PX}px`,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: 22,
        background: theme.deep,
        color: '#ffffff',
        overflow: 'hidden',
      }}
    >
      <img alt="" src={coverUrl(theme)} width={COVER_ART_PX} height={COVER_ART_HEIGHT_PX} style={{ position: 'absolute', right: 0, top: 0, maxWidth: 'none' }} />
      <h1 style={{ ...display, margin: 0, fontSize: doc.title.length > 45 ? 27 : 35, lineHeight: 1.18, color: '#ffffff', overflowWrap: 'anywhere' }}>{doc.title}</h1>
      <dl style={{ margin: 0, display: 'flex', flexWrap: 'wrap', gap: '10px 30px' }}>
        <Fact theme={theme} label="Danışan" value={doc.clientName} />
        {doc.dietitianName && <Fact theme={theme} label="Diyetisyen" value={doc.dietitianName} />}
        <Fact theme={theme} label="Tarih" value={doc.periodLabel} />
      </dl>
    </div>
  )
}

export const PlanDocumentView = forwardRef<HTMLDivElement, { doc: PlanDocument; theme: PdfTheme }>(function PlanDocumentView({ doc, theme }, ref) {
  return (
    <div ref={ref} style={{ width: PAGE_PX.width, boxSizing: 'border-box', background: '#ffffff', color: theme.ink, fontFamily: 'var(--font-sans)', fontSize: 15, lineHeight: 1.45 }}>
      <Cover doc={doc} theme={theme} />
      <div style={{ padding: `0 ${SIDE_PX}px 24px` }}>
        {doc.days.map((day) => {
          // Seçenekli planda bölüm başlığı öğün türüdür; simge başlıkta durur, seçeneklerde tekrarlanmaz.
          const byType = !/^\d+\. Gün/.test(day.heading)
          return day.meals.map((meal, index) => (
            <div key={`${day.heading}-${index}`} data-pdf-block={index === 0 ? '' : day.heading} data-pdf-name={`${day.heading} · ${split(meal.name)[0]}`}>
              {index === 0 && <Heading text={day.heading} icon={byType ? mealIcon(day.heading) : undefined} theme={theme} />}
              <Meal meal={meal} icon={byType ? undefined : mealIcon(meal.name)} theme={theme} />
              {index === day.meals.length - 1 && day.totals && <Totals text={day.totals} theme={theme} strong />}
            </div>
          ))
        })}
        {doc.recommendations.map((line, i) => (
          <div key={i} data-pdf-block={i === 0 ? '' : 'Öneriler'}>
            {i === 0 && <Heading text="Öneriler" theme={theme} />}
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '9px 16px', border: `1px solid ${theme.line}`, borderTop: 0, background: theme.soft }}>
              <Badge icon={RECOMMENDATION_ICONS[recommendationIcon(line)]} theme={theme} />
              <span>{line}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
})
