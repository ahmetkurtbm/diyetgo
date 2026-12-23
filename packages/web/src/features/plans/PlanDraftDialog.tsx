/** Yapay zekâ ile liste taslağı: diyetisyen hedefi verir, taslağı inceler ve isterse plana ekler. */
import { DRAFT_DAYS, nutrientsFor, sumNutrients, type ClientGoal, type DraftMeal, type Food, type MealType } from '@diyetgo/shared'
import { Sparkles } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { Button } from '../../components/ui/Button'
import { Dialog } from '../../components/ui/Dialog'
import { TextField, SelectField } from '../../components/ui/form'
import { useRepositories } from '../../data/context'
import type { OnlineControls } from '../../data/repositories'
import { formatNumber } from '../../lib/format'
import { useSubmit } from '../../lib/use-submit'
import { foodsMatching } from './foods-matching'

type Props = { planId: string; /** Boş günler; taslak bunlara sırayla yazılır. */ emptyDays: number[]; foods: Food[]; mealTypes: MealType[]; /** Planda bulunan öğünler; formda bunlar seçili gelir. */ usedMealTypeIds: ReadonlySet<string>; goal: ClientGoal | null | undefined }

/** Yapay zekâ açıksa düğmeyi ve kalan hakkı gösterir. */
export function PlanDraftButton(props: Props) {
  const { online } = useRepositories()
  const [status, setStatus] = useState<{ enabled: boolean; remaining: number }>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) online?.ai().then(setStatus, () => undefined)
  }, [online, open])

  if (!online || !status?.enabled || props.emptyDays.length === 0) return null
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button disabled={status.remaining === 0} onClick={() => setOpen(true)}>
        <Sparkles aria-hidden className="size-4" />
        Yapay zekâ ile taslak hazırla
      </Button>
      <span className="text-xs text-slate-500">{status.remaining === 0 ? 'Bu ayki hakkınız doldu.' : `Bu ay ${status.remaining} hakkınız var.`}</span>
      <Dialog open={open} onClose={() => setOpen(false)} size="lg" title="Yapay zekâ ile taslak" description="Taslak besin listenizden hazırlanır. Siz inceleyip eklemeden plana yazılmaz.">
        {open && <DraftForm {...props} online={online} onClose={() => setOpen(false)} />}
      </Dialog>
    </div>
  )
}

const optional = (value: string) => (value.trim() === '' ? null : Number(value.replace(',', '.')))

function DraftForm({ planId, emptyDays, foods, mealTypes, usedMealTypeIds, goal, online, onClose }: Props & { online: OnlineControls; onClose: () => void }) {
  const { mealPlans } = useRepositories()
  const { busy, errors, submit } = useSubmit()
  const types = mealTypes.filter((t) => t.archivedAt === null).sort((a, b) => a.sortOrder - b.sortOrder)
  const [days, setDays] = useState(Math.min(3, emptyDays.length))
  const [energy, setEnergy] = useState(goal ? String(Math.round(goal.energyKcal)) : '')
  const [selected, setSelected] = useState(() => new Set((types.some((t) => usedMealTypeIds.has(t.id)) ? types.filter((t) => usedMealTypeIds.has(t.id)) : types).slice(0, 5).map((t) => t.id)))
  const [avoid, setAvoid] = useState('')
  const [draft, setDraft] = useState<DraftMeal[]>()
  const excluded = foodsMatching(foods, avoid)

  function generate(event: FormEvent) {
    event.preventDefault()
    void submit(async () => {
      const meals = await online.draftPlan({
        days,
        energyKcal: optional(energy) ?? 0,
        proteinG: goal?.proteinG ?? null,
        carbsG: goal?.carbsG ?? null,
        fatG: goal?.fatG ?? null,
        mealTypeIds: types.filter((t) => selected.has(t.id)).map((t) => t.id),
        excludeFoodIds: excluded.map((f) => f.id),
      })
      setDraft(meals)
    }, 'Taslak hazır. İnceleyip plana ekleyin.')
  }
  async function add() {
    const meals = draft!.map((meal) => ({ ...meal, dayNumber: emptyDays[meal.dayNumber - 1]! }))
    if (await submit(() => mealPlans.addMeals(planId, meals), 'Taslak plana eklendi. Miktarları düzenleyebilirsiniz.')) onClose()
  }

  if (draft) {
    return (
      <div className="space-y-4">
        <DraftPreview targetKcal={optional(energy) ?? 0} draft={draft} emptyDays={emptyDays} foods={foods} mealTypes={mealTypes} />
        <p className="text-xs text-slate-500">Yapay zekâ hata yapabilir. Alerji, hastalık ve ilaç etkileşimlerini siz kontrol edin. Plan danışana açıksa eklediğiniz öğünler hemen görünür.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={busy} onClick={() => setDraft(undefined)}>
            Geri dön
          </Button>
          <Button variant="primary" disabled={busy} onClick={add}>
            Plana ekle
          </Button>
        </div>
      </div>
    )
  }
  return (
    <form onSubmit={generate} noValidate className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Kaç boş gün doldurulsun?" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          {Array.from({ length: Math.min(DRAFT_DAYS, emptyDays.length) }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {n} gün
            </option>
          ))}
        </SelectField>
        <TextField label="Günlük enerji (kcal)" inputMode="numeric" required value={energy} error={errors.energyKcal} hint={goal ? 'Danışanın hedefinden geldi; makro hedefleri de kullanılır.' : undefined} onChange={(e) => setEnergy(e.target.value)} />
      </div>
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-slate-700">Öğünler</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {types.map((type) => (
            <label key={type.id} className="flex min-h-8 items-center gap-2 text-sm text-slate-800">
              <input
                type="checkbox"
                checked={selected.has(type.id)}
                className="size-4 accent-brand-700"
                onChange={(e) => {
                  const next = new Set(selected)
                  if (e.target.checked) next.add(type.id)
                  else next.delete(type.id)
                  setSelected(next)
                }}
              />
              {type.name}
            </label>
          ))}
        </div>
        {errors.mealTypeIds && <p className="mt-1 text-xs text-red-600">{errors.mealTypeIds}</p>}
      </fieldset>
      <TextField
        label="Kullanılmayacak besinler"
        placeholder="süt, yoğurt, balık"
        value={avoid}
        maxLength={300}
        hint={
          excluded.length > 0
            ? `Çıkarılan ${excluded.length} besin: ${excluded.slice(0, 6).map((f) => f.name).join(', ')}${excluded.length > 6 ? '…' : ''}`
            : 'Virgülle ayırın. Yalnızca adı eşleşen besinler çıkarılır.'
        }
        onChange={(e) => setAvoid(e.target.value)}
      />
      <p className="text-xs text-slate-500">Yapay zekâya yalnızca hedef, öğün adları ve besin listeniz gider. Danışanın adı ve bilgileri gönderilmez.</p>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={busy}>
          <Sparkles aria-hidden className="size-4" />
          {busy ? 'Hazırlanıyor, bir dakika sürebilir…' : 'Taslak hazırla'}
        </Button>
      </div>
    </form>
  )
}

function DraftPreview({ draft, targetKcal, emptyDays, foods, mealTypes }: { draft: DraftMeal[]; targetKcal: number } & Pick<Props, 'emptyDays' | 'foods' | 'mealTypes'>) {
  const foodsById = new Map(foods.map((f) => [f.id, f]))
  return (
    <ol className="space-y-3">
      {[...new Set(draft.map((m) => m.dayNumber))].map((day) => {
        const meals = draft.filter((m) => m.dayNumber === day)
        const total = sumNutrients(meals.flatMap((m) => m.items.flatMap((i) => (foodsById.has(i.foodId) ? [nutrientsFor(foodsById.get(i.foodId)!, i.quantity)] : []))))
        return (
          <li key={day} className="rounded-md border border-slate-200 px-4 py-3 text-sm">
            <p className="flex flex-wrap justify-between gap-x-3 font-semibold text-slate-900">
              <span>{emptyDays[day - 1]}. gün</span>
              <span>
                {formatNumber(total.energyKcal, 0)} kcal
                <span className="font-normal text-slate-500">
                  {' '}
                  · P {formatNumber(total.proteinG, 0)} · K {formatNumber(total.carbsG, 0)} · Y {formatNumber(total.fatG, 0)} g
                </span>
              </span>
            </p>
            {Math.abs(total.energyKcal - targetKcal) > targetKcal * 0.1 && (
              <p className="mt-1 text-xs font-medium text-amber-800">
                Hedefin ({formatNumber(targetKcal, 0)} kcal) {total.energyKcal > targetKcal ? 'üstünde' : 'altında'}. Eklerseniz miktarları düzenleyin.
              </p>
            )}
            <dl className="mt-2 space-y-1">
              {meals.map((meal) => (
                <div key={meal.mealTypeId}>
                  <dt className="inline font-medium text-brand-700">{mealTypes.find((t) => t.id === meal.mealTypeId)?.name}: </dt>
                  <dd className="inline text-slate-700">
                    {meal.items.map((i) => `${foodsById.get(i.foodId)?.name ?? 'Besin'} ${formatNumber(i.quantity, 1)} ${foodsById.get(i.foodId)?.baseUnit ?? 'g'}`).join(', ')}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        )
      })}
    </ol>
  )
}
