/** Hesaplı sürümün aboneliği: sunucu bildirir, cihaz saklar. */
export type Plan = {
  status: 'trial' | 'active' | 'expired'
  /** Deneme ve ödenmiş dönemden geç biteninin bitiş anı (UTC ISO 8601). */
  endsAt: string
  monthlyPriceTry: number
}

export const PLAN_EXPIRED_MESSAGE = 'Deneme süreniz veya aboneliğiniz bitti. Kayıtlarınız duruyor; değişiklik yapmak için planınızı yenileyin.'
