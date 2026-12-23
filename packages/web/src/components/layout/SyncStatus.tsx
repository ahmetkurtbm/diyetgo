/** Cihazdaki kayıtların sunucuya gönderilip gönderilmediği (yalnızca API modunda). */
import { CloudAlert, CloudCheck, CloudOff, RefreshCw } from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { goToLogin } from '../../data/api/gate'
import { useRepositories } from '../../data/context'
import type { SyncControls, SyncStatus } from '../../data/repositories'

const NOTHING: SyncStatus = { state: 'idle', pending: 0, message: null }
const noSubscription = () => () => undefined

function useSyncStatus(sync: SyncControls | null): SyncStatus {
  return useSyncExternalStore(sync?.subscribe ?? noSubscription, sync?.status ?? (() => NOTHING))
}

function describe({ state, pending }: SyncStatus): string {
  const waiting = pending > 0 ? `, ${pending} değişiklik bekliyor` : ''
  if (state === 'offline') return `Çevrimdışı${waiting}`
  if (state === 'signed_out') return `Oturum kapalı${waiting}`
  if (state === 'error') return `Eşitlenemedi${waiting}`
  return state === 'syncing' || pending > 0 ? 'Kaydediliyor' : 'Tüm değişiklikler kaydedildi'
}

/** Üst menüdeki simge. */
export function SyncIndicator() {
  const { sync } = useRepositories()
  const status = useSyncStatus(sync)
  if (!sync) return null
  const { state, pending } = status
  const problem = state === 'offline' || state === 'signed_out' || state === 'error'
  const Icon = state === 'offline' ? CloudOff : problem ? CloudAlert : state === 'syncing' || pending > 0 ? RefreshCw : CloudCheck
  return (
    <span role="img" aria-label={describe(status)} title={describe(status)} className={`flex size-9 items-center justify-center ${problem ? 'text-amber-700' : 'text-slate-500'}`}>
      <Icon aria-hidden className="size-4" />
    </span>
  )
}

/** Kullanıcının bilmesi gereken bir durum varsa sayfanın üstünde açıklar. */
export function SyncBar() {
  const { sync } = useRepositories()
  const { state, pending, message } = useSyncStatus(sync)
  const [busy, setBusy] = useState(false)
  if (!sync || state === 'idle' || state === 'syncing') return null

  const waiting = pending > 0 ? `${pending} değişiklik bu cihazda kayıtlı` : null
  const text = {
    offline: waiting ? `İnternet yok. ${waiting}; bağlantı gelince gönderilecek.` : 'İnternet yok. Çalışmaya devam edebilirsiniz; değişiklikler bağlantı gelince gönderilir.',
    signed_out: waiting ? `Oturumunuz kapandı. ${waiting}; göndermek için giriş yapın.` : 'Oturumunuz kapandı. Değişikliklerin gönderilmesi için giriş yapın.',
    error: `${waiting ? `${waiting} ama gönderilemedi` : 'Kayıtlar eşitlenemedi'}: ${message ?? 'beklenmeyen bir hata oluştu.'}`,
  }[state]

  return (
    <aside aria-label="Eşitleme durumu" className="border-b border-amber-200 bg-amber-50">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm text-amber-900 sm:px-6">
        <p role="status">{text}</p>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            if (state === 'signed_out') return goToLogin()
            setBusy(true)
            void sync.now().finally(() => setBusy(false))
          }}
          className="h-9 rounded-md px-3 font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-60 pointer-coarse:h-11"
        >
          {state === 'signed_out' ? 'Giriş yap' : busy ? 'Deneniyor…' : 'Şimdi dene'}
        </button>
      </div>
    </aside>
  )
}
