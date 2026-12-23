/** Planın danışan ekranında görünüp görünmediği. */
import { Eye, EyeOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Button } from '../../components/ui/Button'
import { useToast } from '../../components/ui/toast-context'
import type { OnlineControls, PlanShare } from '../../data/repositories'
import { errorMessage } from '../../lib/errors'

export function PlanShareBar({ planId, clientId, online }: { planId: string; clientId: string; online: OnlineControls }) {
  const toast = useToast()
  const [share, setShare] = useState<PlanShare | 'unknown'>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let current = true
    online.planShare(planId).then(
      (value) => current && setShare(value),
      () => current && setShare('unknown'),
    )
    return () => {
      current = false
    }
  }, [online, planId, clientId])

  if (!share) return null
  if (share === 'unknown') return <p className="mb-6 text-sm text-slate-500">Planın danışana gösterilip gösterilmediği şu an öğrenilemedi. İnternet bağlantınızı kontrol edin.</p>
  const { shared, access } = share

  async function toggle() {
    setBusy(true)
    try {
      setShare(await online.setPlanShare(planId, !shared))
      toast.success(shared ? 'Plan danışandan gizlendi.' : 'Plan danışana gösteriliyor.')
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-surface px-5 py-3">
      <p className="text-sm text-slate-700">
        {shared ? 'Danışan bu planı görüyor; yaptığınız değişiklikler ona da yansır. Notlarınız görünmez.' : 'Danışan bu planı görmüyor.'}
        {shared && access !== 'connected' && (
          <>
            {' '}
            Danışan henüz bağlı değil,{' '}
            <Link to={`/clients/${clientId}`} className="font-medium text-brand-700 hover:underline">
              davet edin
            </Link>
            .
          </>
        )}
      </p>
      <Button size="sm" variant={shared ? 'secondary' : 'primary'} disabled={busy} onClick={toggle}>
        {shared ? <EyeOff aria-hidden className="size-4" /> : <Eye aria-hidden className="size-4" />}
        {shared ? 'Danışandan gizle' : 'Danışana göster'}
      </Button>
    </div>
  )
}
