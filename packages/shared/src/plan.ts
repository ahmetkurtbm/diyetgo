/** Abonelik paketleri. Arşivlenmiş danışanlar sınıra sayılmaz; `clientLimit: null` sınırsızdır. */
export const PLAN_PACKAGES = [
  { id: 'baslangic', name: 'Başlangıç', clientLimit: 15, monthlyPriceTry: 149 },
  { id: 'standart', name: 'Standart', clientLimit: 50, monthlyPriceTry: 299 },
  { id: 'sinirsiz', name: 'Sınırsız', clientLimit: null, monthlyPriceTry: 499 },
] as const

export type PlanPackageId = (typeof PLAN_PACKAGES)[number]['id']

/** Hesaplı sürümün aboneliği: sunucu bildirir, cihaz saklar. */
export type Plan = {
  status: 'trial' | 'active' | 'expired'
  /** Deneme ve ödenmiş dönemden geç biteninin bitiş anı (UTC ISO 8601). */
  endsAt: string
  /** Ödenmiş paket; denemede `null`dır ve danışan sınırı yoktur. */
  package: PlanPackageId | null
}

export const PLAN_EXPIRED_MESSAGE = 'Deneme süreniz veya aboneliğiniz bitti. Kayıtlarınız duruyor; değişiklik yapmak için planınızı yenileyin.'

export const planPackage = (plan: Pick<Plan, 'package'>) => PLAN_PACKAGES.find(({ id }) => id === plan.package) ?? null

export const clientLimitMessage = (limit: number) =>
  `Paketiniz en çok ${limit} aktif danışana izin veriyor. Yeni danışan için paketinizi yükseltin veya artık görüşmediğiniz danışanları arşivleyin.`
