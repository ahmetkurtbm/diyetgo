import { istanbulDateOf, PLAN_PACKAGES, type MealType } from '@diyetgo/shared'
import { Archive, ArchiveRestore, CheckCircle2, Download, Pencil, Plus, RefreshCw, RotateCcw, Trash2, Upload, Utensils } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import { Link } from 'react-router'
import { useAccount } from '../../components/layout/account-context'
import { useRepositories, useRepositoryQuery } from '../../data/context'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/Dialog'
import { Badge, EmptyState, ErrorState, LoadingState } from '../../components/ui/feedback'
import { TextField } from '../../components/ui/form'
import { Card, CardHeader, PageHeader } from '../../components/ui/layout'
import { useToast } from '../../components/ui/toast-context'
import { errorMessage, fieldErrorsOf } from '../../lib/errors'
import { clearDemoStorage } from '../../data/demo/store'
import { applyUpdate, checkForUpdate, subscribeUpdate, updateReady, type UpdateCheck } from '../../lib/app-update'
import { downloadBackup } from '../../lib/backup'
import { saveBlob } from '../../lib/files'
import { legalDocuments, operator } from '../legal/legal-content'
import { BillingSection } from './BillingSection'
import { BookingSection } from './BookingSection'
import { RemindersSection } from '../reminders/ReminderControls'
import { formatDate, formatDateTime, formatPrice, today } from '../../lib/format'
import { parseNumber } from '../../lib/forms'
import { planState } from '../../lib/plan'

export function SettingsPage() {
  const { demo, online } = useRepositories()
  return (
    <>
      <PageHeader title="Ayarlar" description={demo ? 'Öğün türlerini yönetin ve demo verilerini sıfırlayın.' : 'Öğün türlerini yönetin.'} />
      <div className="space-y-6">
        <PlanSection />
        <MealTypesSection />
        {online && <BookingSection online={online} />}
        <RemindersSection />
        <VersionSection />
        <DemoDataSection />
        <DownloadDataSection />
        <ImportSection />
        <DeleteDataSection />
        <SupportSection />
      </div>
    </>
  )
}

/** Abonelik durumu (yalnızca abonelik açıkken). */
function PlanSection() {
  const { online } = useRepositories()
  const plan = useAccount()?.plan
  if (!plan) return null
  const { expired, daysLeft } = planState(plan)
  const date = formatDate(istanbulDateOf(plan.endsAt))
  const description = expired
    ? 'Deneme süreniz veya aboneliğiniz bitti. Kayıtlarınız duruyor, yeni kayıt ekleyemez ve düzenleyemezsiniz.'
    : plan.status === 'active'
      ? `Aboneliğiniz geçerli. Abonelik bitişi: ${date}.`
      : `Deneme süreniz sürüyor, ${daysLeft} gün kaldı. Deneme bitişi: ${date}.`

  return (
    <Card>
      <CardHeader title="Planım" description={description} />
      <div className="space-y-1 px-5 py-4 text-sm">
        <ul className="divide-y divide-slate-100">
          {PLAN_PACKAGES.map(({ id, name, clientLimit, monthlyPriceTry }) => (
            <li key={id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
              <span className="text-slate-600">
                <span className="font-medium text-slate-900">{name}</span> · {clientLimit === null ? 'sınırsız danışan' : `${clientLimit} aktif danışana kadar`}
                {id === plan.package && ' · şu anki paketiniz'}
              </span>
              <span className="font-medium text-slate-900">{formatPrice(monthlyPriceTry)} / ay</span>
            </li>
          ))}
        </ul>
        <p className="text-slate-500">Bütün özellikler her pakette vardır. Arşivlenen danışanlar sayılmaz; deneme süresinde danışan sınırı yoktur.</p>
        {online && <BillingSection online={online} plan={plan} />}
      </div>
    </Card>
  )
}

function MealTypeForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: { name: string; sortOrder: string }
  submitLabel: string
  onSubmit: (input: { name: string; sortOrder: number }) => Promise<void>
  onCancel: () => void
}) {
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      await onSubmit({ name: values.name, sortOrder: parseNumber(values.sortOrder) })
    } catch (error) {
      setErrors(fieldErrorsOf(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="grid gap-3 bg-slate-50 px-5 py-4 sm:grid-cols-[1fr_8rem_auto] sm:items-start">
      <TextField label="Öğün türü adı" required value={values.name} error={errors.name} onChange={(e) => setValues({ ...values, name: e.target.value })} />
      <TextField
        label="Sıra"
        inputMode="numeric"
        required
        value={values.sortOrder}
        error={errors.sortOrder}
        onChange={(e) => setValues({ ...values, sortOrder: e.target.value })}
      />
      <div className="flex gap-2 sm:pt-6">
        <Button type="submit" variant="primary" disabled={busy}>
          {submitLabel}
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          Vazgeç
        </Button>
      </div>
    </form>
  )
}

function MealTypesSection() {
  const repositories = useRepositories()
  const toast = useToast()
  const query = useRepositoryQuery((r) => r.mealTypes.list({ includeArchived: true }), [])
  const [editing, setEditing] = useState<string | 'new' | null>(null)
  const [deleting, setDeleting] = useState<MealType | null>(null)

  const mealTypes = query.data ?? []
  const nextOrder = String(Math.max(0, ...mealTypes.map((t) => t.sortOrder)) + 1)

  async function run(action: () => Promise<unknown>, success: string) {
    try {
      await action()
      toast.success(success)
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  return (
    <Card>
      <CardHeader
        title="Öğün türleri"
        description="Planlarda kullanılan öğünler (kahvaltı, ara öğün vb.). Sıra numarası menüdeki sırayı belirler."
        actions={
          editing !== 'new' && (
            <Button variant="primary" size="sm" onClick={() => setEditing('new')}>
              <Plus aria-hidden className="size-4" />
              Öğün türü ekle
            </Button>
          )
        }
      />
      {editing === 'new' && (
        <MealTypeForm
          initial={{ name: '', sortOrder: nextOrder }}
          submitLabel="Ekle"
          onCancel={() => setEditing(null)}
          onSubmit={async (input) => {
            await repositories.mealTypes.create(input)
            setEditing(null)
            toast.success('Öğün türü eklendi.')
          }}
        />
      )}
      {query.status === 'loading' && <LoadingState />}
      {query.status === 'error' && <ErrorState error={query.error} />}
      {query.status === 'success' && mealTypes.length === 0 && (
        <EmptyState icon={Utensils} title="Henüz öğün türü yok" description="Plan oluşturmadan önce en az bir öğün türü ekleyin." />
      )}
      {mealTypes.length > 0 && (
        <ul className="divide-y divide-slate-200">
          {mealTypes.map((mealType) =>
            editing === mealType.id ? (
              <li key={mealType.id}>
                <MealTypeForm
                  initial={{ name: mealType.name, sortOrder: String(mealType.sortOrder) }}
                  submitLabel="Kaydet"
                  onCancel={() => setEditing(null)}
                  onSubmit={async (input) => {
                    await repositories.mealTypes.update(mealType.id, input)
                    setEditing(null)
                    toast.success('Öğün türü güncellendi.')
                  }}
                />
              </li>
            ) : (
              <li key={mealType.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                <span className="w-8 text-sm tabular-nums text-slate-500">{mealType.sortOrder}</span>
                <span className="flex-1 text-sm font-medium text-slate-900">{mealType.name}</span>
                {mealType.archivedAt && <Badge>Arşivde</Badge>}
                <div className="flex gap-1">
                  <Button variant="ghost" size="sm" onClick={() => setEditing(mealType.id)} aria-label={`${mealType.name} düzenle`}>
                    <Pencil aria-hidden className="size-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={mealType.archivedAt ? `${mealType.name} arşivden çıkar` : `${mealType.name} arşivle`}
                    onClick={() =>
                      run(
                        () => repositories.mealTypes.setArchived(mealType.id, mealType.archivedAt === null),
                        mealType.archivedAt ? 'Öğün türü arşivden çıkarıldı.' : 'Öğün türü arşivlendi.',
                      )
                    }
                  >
                    {mealType.archivedAt ? <ArchiveRestore aria-hidden className="size-4" /> : <Archive aria-hidden className="size-4" />}
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setDeleting(mealType)} aria-label={`${mealType.name} sil`}>
                    <Trash2 aria-hidden className="size-4" />
                  </Button>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title="Öğün türü silinsin mi?"
        description={`"${deleting?.name ?? ''}" kalıcı olarak silinir. Bir planda kullanılıyorsa silinemez; bunun yerine arşivleyebilirsiniz.`}
        confirmLabel="Sil"
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const target = deleting
          setDeleting(null)
          if (target) void run(() => repositories.mealTypes.remove(target.id), 'Öğün türü silindi.')
        }}
      />
    </Card>
  )
}

const collectionLabels: Record<string, string> = {
  clients: 'Danışan',
  measurements: 'Ölçüm',
  foods: 'Besin',
  mealTypes: 'Öğün türü',
  mealPlans: 'Beslenme planı',
  planMeals: 'Plan öğünü',
  planMealItems: 'Öğün içeriği',
  appointments: 'Randevu',
  clientGoals: 'Hedef',
}

function DemoDataSection() {
  const repositories = useRepositories()
  const toast = useToast()
  const info = useRepositoryQuery((r) => (r.demo ? r.demo.info() : Promise.resolve(null)), [])
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [restoring, setRestoring] = useState<{ name: string; text: string } | null>(null)

  if (!repositories.demo) return null
  const demo = repositories.demo

  async function backup() {
    try {
      await downloadBackup(demo)
      toast.success('Yedek dosyası indirildi.')
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }

  async function restore() {
    if (!restoring) return
    setBusy(true)
    try {
      await demo.importBackup(restoring.text)
      toast.success('Yedek geri yüklendi.')
      setRestoring(null)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  async function reset() {
    setBusy(true)
    try {
      await demo.reset()
      toast.success('Demo verileri sıfırlandı ve örnek veriler yeniden yüklendi.')
      setConfirming(false)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader
        title="Demo verileri"
        description="Demo modunda tüm veriler yalnızca bu tarayıcıda tutulur; cihazlar arasında paylaşılmaz. Yedek dosyası almadıkça yedeklenmez."
      />
      <div className="space-y-4 px-5 py-4">
        {info.status === 'success' && info.data && (
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <div className="flex justify-between gap-2 sm:block">
              <dt className="text-slate-500">Örnek veriler yüklendi</dt>
              <dd className="font-medium text-slate-900">{formatDateTime(info.data.seededAt)}</dd>
            </div>
            <div className="flex justify-between gap-2 sm:block">
              <dt className="text-slate-500">Kayıt durumu</dt>
              <dd className="font-medium text-slate-900">{info.data.persistent ? 'Bu tarayıcıda kaydediliyor' : 'Kaydedilmiyor (yalnızca bellekte)'}</dd>
            </div>
          </dl>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 p-4">
          <p className="min-w-0 flex-1 basis-60 text-sm text-slate-700">
            Verilerinizi kaybetmemek için haftada bir yedek alın; yedek dosyasıyla başka cihaza da taşıyabilirsiniz.
            <span className="block text-xs text-slate-500">
              Son yedek: {info.data?.lastBackupAt ? formatDateTime(info.data.lastBackupAt) : 'hiç alınmadı'}
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void backup()}>
              <Download aria-hidden className="size-4" />
              Yedek al
            </Button>
            <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-slate-300 bg-surface px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 pointer-coarse:h-11">
              <Upload aria-hidden className="size-4" />
              Yedekten geri yükle
              <input
                type="file"
                accept="application/json,.json"
                className="sr-only"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file) setRestoring({ name: file.name, text: await file.text() })
                }}
              />
            </label>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 p-4">
          <p className="text-sm text-red-800">Sıfırlama, bu tarayıcıdaki tüm Diyetgo demo verilerini siler ve örnek verileri yeniden yükler. Bu işlem geri alınamaz.</p>
          <Button variant="danger" onClick={() => setConfirming(true)}>
            <RotateCcw aria-hidden className="size-4" />
            Demo verilerini sıfırla
          </Button>
        </div>
      </div>
      <ConfirmDialog
        open={restoring !== null}
        busy={busy}
        title="Yedek geri yüklensin mi?"
        description={`"${restoring?.name ?? ''}" dosyasındaki veriler, bu tarayıcıdaki mevcut verilerin yerine geçer. Mevcut veriler silinir.`}
        confirmLabel="Evet, geri yükle"
        onCancel={() => setRestoring(null)}
        onConfirm={() => void restore()}
      />
      <ConfirmDialog
        open={confirming}
        busy={busy}
        title="Demo verileri sıfırlansın mı?"
        description="Aşağıdaki kayıtlar silinir ve örnek veriler yeniden yüklenir. Diğer sitelerin ve uygulamaların verileri etkilenmez."
        confirmLabel="Evet, tüm demo verilerini sıfırla"
        onCancel={() => setConfirming(false)}
        onConfirm={reset}
      >
        {info.data && (
          <ul className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
            {Object.entries(info.data.counts).map(([name, count]) => (
              <li key={name} className="flex justify-between">
                <span className="text-slate-600">{collectionLabels[name] ?? name}</span>
                <span className="font-medium tabular-nums text-slate-900">{count}</span>
              </li>
            ))}
          </ul>
        )}
      </ConfirmDialog>
    </Card>
  )
}

/** Hesaptaki bütün kayıtları dosya olarak indirir (yalnızca API modu). */
function DownloadDataSection() {
  const { account } = useRepositories()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  if (!account) return null
  const controls = account

  async function download() {
    setBusy(true)
    try {
      saveBlob(new Blob([await controls.exportBackup()], { type: 'application/json' }), `diyetgo-verilerim-${today()}.json`)
      toast.success('Verileriniz indirildi.')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader
        title="Verilerimi indir"
        description="Bütün kayıtlarınızı tek dosyada alın. Dosyada danışanlarınızın sağlık bilgileri bulunur; güvenli bir yerde saklayın."
        actions={
          <Button disabled={busy} onClick={() => void download()}>
            <Download aria-hidden className="size-4" />
            Verilerimi indir
          </Button>
        }
      />
    </Card>
  )
}

/** Destek sayfası ve yasal metinlerin bağlantıları; metinler işletmeci bilgisi girilmişse vardır. */
function SupportSection() {
  const links = [{ to: '/destek', label: 'Destek' }, ...(operator ? legalDocuments.map((d) => ({ to: `/yasal/${d.slug}`, label: d.title })) : [])]
  return (
    <Card>
      <CardHeader title="Destek ve yasal bilgiler" />
      <ul className="space-y-2 px-5 py-4 text-sm">
        {links.map(({ to, label }) => (
          <li key={to}>
            <Link to={to} className="font-medium text-brand-700 hover:underline">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** Yedek dosyasındaki kayıtları hesaba ekler (yalnızca API modu). */
function ImportSection() {
  const { account } = useRepositories()
  const toast = useToast()
  const [file, setFile] = useState<{ name: string; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  if (!account) return null
  const controls = account

  async function run() {
    if (!file) return
    setBusy(true)
    try {
      const { added, existing } = await controls.importBackup(file.text)
      toast.success(added === 0 ? 'Yedekteki kayıtların hepsi hesabınızda zaten var.' : `${added} kayıt eklendi${existing ? `, ${existing} kayıt zaten vardı` : ''}.`)
      setFile(null)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader
        title="Yedekten aktar"
        description="İndirdiğiniz yedek dosyasını hesabınıza ekleyin. Hesabınızdaki kayıtlar silinmez veya değişmez."
        actions={
          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-slate-300 bg-surface px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 pointer-coarse:h-11">
            <Upload aria-hidden className="size-4" />
            Yedek dosyası seç
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={async (e) => {
                const chosen = e.target.files?.[0]
                e.target.value = ''
                if (chosen) setFile({ name: chosen.name, text: await chosen.text() })
              }}
            />
          </label>
        }
      />
      <ConfirmDialog
        open={file !== null}
        busy={busy}
        title="Yedek hesabınıza eklensin mi?"
        description={`"${file?.name ?? ''}" dosyasındaki, hesabınızda bulunmayan kayıtlar eklenir.`}
        confirmLabel="Ekle"
        danger={false}
        onCancel={() => setFile(null)}
        onConfirm={() => void run()}
      />
    </Card>
  )
}

/** Hesaptaki tüm verilerin silinmesi (yalnızca API modu). Giriş hesabının kendisi auth'tadır, burada silinmez. */
function DeleteDataSection() {
  const { account } = useRepositories()
  const signedIn = useAccount()
  const [confirming, setConfirming] = useState(false)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  if (!account || !signedIn) return null
  const { email, signOut } = signedIn
  const controls = account

  function close() {
    setConfirming(false)
    setTyped('')
    setError(undefined)
  }

  async function remove() {
    if (typed.trim().toLowerCase() !== email.toLowerCase()) return setError('E-posta adresinizi aynen yazın')
    setBusy(true)
    try {
      await controls.remove()
      // Bu tarayıcıda kalan Diyetgo ayarları (diyetisyen adı, tercihler, hatırlatma kayıtları) da temizlenir.
      try {
        clearDemoStorage(localStorage)
      } catch {
        // Temizlenemese de kayıtlar silinmiştir.
      }
      if (signOut) signOut()
      else window.location.assign('/')
    } catch (reason) {
      setError(errorMessage(reason))
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader
        title="Verilerimi sil"
        description="Tüm danışan, ölçüm, plan, randevu, besin ve tarif kayıtlarınız kalıcı olarak silinir. Aboneliğiniz varsa iptal edilir. Bu işlem geri alınamaz. Giriş hesabınız açık kalır."
        actions={
          <Button variant="danger" size="sm" onClick={() => setConfirming(true)}>
            <Trash2 aria-hidden className="size-4" />
            Verilerimi sil
          </Button>
        }
      />
      <ConfirmDialog
        open={confirming}
        title="Tüm verileriniz silinsin mi?"
        description={`Bu işlem geri alınamaz. Onaylamak için e-posta adresinizi yazın: ${email}`}
        confirmLabel="Kalıcı olarak sil"
        busy={busy}
        onCancel={close}
        onConfirm={() => void remove()}
      >
        <TextField label="E-posta adresiniz" type="email" autoComplete="off" value={typed} error={error} onChange={(e) => setTyped(e.target.value)} />
      </ConfirmDialog>
    </Card>
  )
}

/**
 * Sürüm: uygulamanın yeni sürümü olup olmadığını denetler. Alttaki "yeni sürüm hazır" önerisini
 * kaçıran veya kapatan kullanıcı güncellemeyi buradan yapabilir. Bölüm açılınca kendiliğinden denetler.
 */
function VersionSection() {
  const ready = useSyncExternalStore(subscribeUpdate, updateReady)
  const [result, setResult] = useState<'checking' | UpdateCheck>('checking')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    void checkForUpdate().then((next) => active && setResult(next))
    return () => {
      active = false
    }
  }, [])

  async function recheck() {
    setResult('checking')
    setResult(await checkForUpdate())
  }

  async function update() {
    setBusy(true)
    try {
      await applyUpdate()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader title="Sürüm" description={`Yüklü sürüm: ${formatDateTime(__BUILD_TIME__)} derlemesi.`} />
      <div className="space-y-3 px-5 py-4 text-sm">
        {ready ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-brand-200 bg-brand-50 p-4">
            <p className="min-w-0 flex-1 basis-60 text-brand-900">
              <strong>Yeni sürüm hazır.</strong> Güncelleyince sayfa yenilenir; kaydedilmemiş yazılar kaybolabilir, kayıtlı verileriniz korunur.
            </p>
            <Button variant="primary" disabled={busy} onClick={() => void update()}>
              <RefreshCw aria-hidden className="size-4" />
              Yeni sürüme güncelle
            </Button>
          </div>
        ) : result === 'checking' ? (
          <p className="flex items-center gap-2 text-slate-600" role="status">
            <RefreshCw aria-hidden className="size-4 animate-spin" />
            Güncellemeler denetleniyor…
          </p>
        ) : result === 'unsupported' ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-slate-600">Bu tarayıcıda güncellemeler otomatik denetlenemiyor. Sayfayı yenileyerek en yeni sürüme geçebilirsiniz.</p>
            <Button onClick={() => window.location.reload()}>
              <RefreshCw aria-hidden className="size-4" />
              Sayfayı yenile
            </Button>
          </div>
        ) : result === 'offline' ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-slate-600">Güncellemeler denetlenemedi. İnternet bağlantınızı kontrol edip tekrar deneyin.</p>
            <Button onClick={() => void recheck()}>Tekrar dene</Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="flex items-center gap-2 font-medium text-slate-800">
              <CheckCircle2 aria-hidden className="size-4 text-brand-700" />
              Güncelsiniz. En yeni sürümü kullanıyorsunuz.
            </p>
            <Button onClick={() => void recheck()}>Tekrar denetle</Button>
          </div>
        )}
      </div>
    </Card>
  )
}
