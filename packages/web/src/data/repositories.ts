/**
 * Arayüzün veri erişim sözleşmesi. Bileşenler yalnızca bu arayüzleri kullanır; verinin
 * yalnızca bu tarayıcıda mı (demo) yoksa sunucuyla eşitlenerek mi (API modu) tutulduğunu bilmez.
 */
import type {
  CopyMealsInput,
  CopyMealsResult,
  Appointment,
  AppointmentInput,
  AppointmentStatus,
  BillingState,
  BookingSettings,
  CheckoutInput,
  DraftMeal,
  DraftRequest,
  Client,
  ClientCondition,
  ClientConditionInput,
  ClientGoal,
  ClientGoalInput,
  ClientMedication,
  ClientMedicationInput,
  ClientRecommendation,
  ClientRecommendationInput,
  ClientInput,
  Food,
  FoodInput,
  MealPlan,
  MealPlanInput,
  MealType,
  Plan,
  MealTypeInput,
  Measurement,
  MeasurementInput,
  PlanMeal,
  PlanMealInput,
  PlanMealItem,
  PlanMealItemInput,
  RecipeIngredient,
  RecipeIngredientsInput,
} from '@diyetgo/shared'

export type RepositoryErrorCode = 'validation' | 'not_found' | 'conflict' | 'restricted' | 'unauthorized' | 'client_account' | 'storage' | 'offline'

/**
 * - `validation`: girdi geçersiz; `fieldErrors` alan bazında mesajları içerir.
 * - `not_found`: kayıt yok.
 * - `conflict`: iş kuralı çakışması (randevu saati, hedef dönemi, aynı gün aynı öğün); `conflictingIds` doludur.
 * - `restricted`: ilişkili kayıtlar nedeniyle işlem engellendi (ör. planı olan danışan silinemez).
 * - `unauthorized`: oturum kapalı (yalnızca API modu).
 * - `client_account`: giriş yapan kişi diyetisyen değil danışan (yalnızca API modu).
 * - `storage`: veri cihaza kaydedilemedi.
 * - `offline`: sunucuya ulaşılamadı (yalnızca API modu).
 */
export class RepositoryError extends Error {
  readonly code: RepositoryErrorCode
  readonly fieldErrors: Readonly<Record<string, string>>
  readonly conflictingIds: readonly string[]

  constructor(
    code: RepositoryErrorCode,
    message: string,
    extra: { fieldErrors?: Record<string, string>; conflictingIds?: string[] } = {},
  ) {
    super(message)
    this.name = 'RepositoryError'
    this.code = code
    this.fieldErrors = extra.fieldErrors ?? {}
    this.conflictingIds = extra.conflictingIds ?? []
  }
}

export type ArchiveFilter = { includeArchived?: boolean }

export interface ClientRepository {
  list(options?: ArchiveFilter & { search?: string }): Promise<Client[]>
  get(id: string): Promise<Client>
  create(input: ClientInput): Promise<Client>
  update(id: string, input: ClientInput): Promise<Client>
  setArchived(id: string, archived: boolean): Promise<Client>
  /** Ölçüm, plan, randevu, hedef, ilaç, hastalık veya önerisi olan danışan silinemez (`restricted`). */
  remove(id: string): Promise<void>
  /**
   * Danışanı ve bütün kayıtlarını kalıcı olarak siler. API modunda internet gerekir (`offline`) ve
   * abonelik bitmişken de çalışır.
   */
  erase(id: string): Promise<void>
}

export interface MeasurementRepository {
  /** En yeni ölçüm önce. */
  listByClient(clientId: string): Promise<Measurement[]>
  create(input: MeasurementInput): Promise<Measurement>
  update(id: string, input: MeasurementInput): Promise<Measurement>
  remove(id: string): Promise<void>
}

export interface FoodRepository {
  list(options?: ArchiveFilter & { search?: string }): Promise<Food[]>
  get(id: string): Promise<Food>
  create(input: FoodInput): Promise<Food>
  update(id: string, input: FoodInput): Promise<Food>
  setArchived(id: string, archived: boolean): Promise<Food>
  /** Bir öğün içeriğinde veya tarifte kullanılan besin silinemez (`restricted`). */
  remove(id: string): Promise<void>
  /** Besini kullanan plan sayısı; düzenlemede canlı hesaplama uyarısı için. */
  countPlansUsing(id: string): Promise<number>
  /** Tüm tariflerin malzemeleri; tarif değerleri `resolveRecipeFoods` ile bunlardan hesaplanır. */
  listIngredients(): Promise<RecipeIngredient[]>
  /** Tarifin malzemelerini liste sırasıyla değiştirir; tarif olmayan besinde `validation`. */
  setIngredients(recipeId: string, ingredients: RecipeIngredientsInput): Promise<RecipeIngredient[]>
}

export interface MealTypeRepository {
  /** `sortOrder`'a göre sıralı. */
  list(options?: ArchiveFilter): Promise<MealType[]>
  create(input: MealTypeInput): Promise<MealType>
  update(id: string, input: MealTypeInput): Promise<MealType>
  setArchived(id: string, archived: boolean): Promise<MealType>
  /** Bir planda kullanılan öğün türü silinemez (`restricted`). */
  remove(id: string): Promise<void>
}

export type MealPlanDetail = { plan: MealPlan; meals: PlanMeal[]; items: PlanMealItem[] }

export interface MealPlanRepository {
  /** En yeni başlangıç tarihi önce. */
  list(options?: ArchiveFilter & { clientId?: string }): Promise<MealPlan[]>
  get(id: string): Promise<MealPlanDetail>
  create(input: MealPlanInput): Promise<MealPlan>
  update(id: string, input: MealPlanInput): Promise<MealPlan>
  setArchived(id: string, archived: boolean): Promise<MealPlan>
  /** Plan, öğünleri ve öğün içerikleriyle birlikte silinir. */
  remove(id: string): Promise<void>
  /** Planı öğünleri ve içerikleriyle kopyalar; plan süresi korunur. */
  copy(id: string, target: { clientId: string; startDate: string; title: string }): Promise<MealPlan>
  /** Öğünleri aynı planda başka günlere/öğünlere kopyalar; hedefte öğün varsa içerikler sonuna eklenir. */
  copyMeals(planId: string, input: CopyMealsInput): Promise<CopyMealsResult>
  addMeal(input: PlanMealInput): Promise<PlanMeal>
  /** Taslaktaki öğünleri içerikleriyle birlikte tek seferde ekler. Hedefte aynı öğün varsa hiçbiri eklenmez. */
  addMeals(planId: string, meals: DraftMeal[]): Promise<void>
  updateMeal(id: string, input: PlanMealInput): Promise<PlanMeal>
  /** Öğün, içerikleriyle birlikte silinir. */
  removeMeal(id: string): Promise<void>
  addItem(input: PlanMealItemInput): Promise<PlanMealItem>
  updateItem(id: string, input: PlanMealItemInput): Promise<PlanMealItem>
  removeItem(id: string): Promise<void>
}

export interface AppointmentRepository {
  /** `from`/`to`: UTC zaman aralığı, yarı açık `[from, to)`. Başlangıç zamanına göre sıralı. */
  list(options?: { from?: string; to?: string; clientId?: string; status?: AppointmentStatus }): Promise<Appointment[]>
  create(input: AppointmentInput): Promise<Appointment>
  update(id: string, input: AppointmentInput): Promise<Appointment>
  cancel(id: string): Promise<Appointment>
  remove(id: string): Promise<void>
}

export interface GoalRepository {
  /** En yeni dönem önce. */
  listByClient(clientId: string): Promise<ClientGoal[]>
  /** Önceki açık hedef gerekiyorsa aynı işlemde kapatılır ve `closed` olarak döner. */
  create(input: ClientGoalInput): Promise<{ goal: ClientGoal; closed: ClientGoal | null }>
  update(id: string, input: ClientGoalInput): Promise<ClientGoal>
  remove(id: string): Promise<void>
}

/**
 * Danışana bağlı, alt kaydı olmayan basit kayıt (ilaç, hastalık, öneri): danışan altında listelenir,
 * serbestçe silinebilir. Danışanın bu kayıtları varken danışan silinemez (`restricted`).
 */
export interface ClientRecordRepository<T, I> {
  listByClient(clientId: string): Promise<T[]>
  create(input: I): Promise<T>
  update(id: string, input: I): Promise<T>
  remove(id: string): Promise<void>
}

export type DemoInfo = { persistent: boolean; seededAt: string; counts: Record<string, number>; /** Son yedeğin alındığı an; hiç alınmadıysa `null`. */ lastBackupAt: string | null }

/** Yalnızca demo modunda bulunur. */
export interface DemoControls {
  info(): Promise<DemoInfo>
  /** Yalnızca Diyetgo demo verilerini siler ve örnek verileri yeniden yükler. */
  reset(): Promise<void>
  /** Tüm demo verilerini yedek dosyası içeriği (JSON) olarak döndürür. */
  exportBackup(): Promise<string>
  /** Yedek dosyası kaydedildikten sonra yedek zamanını işler. */
  recordBackup(): Promise<void>
  /** Yedek dosyasını doğrulayıp mevcut verilerin yerine yükler; geçersizse hiçbir şey değişmez. */
  importBackup(text: string): Promise<void>
}

export type AccountInfo = { id: string; name: string; email: string; canSignOut: boolean; /** `null`: abonelik kapalı. */ plan: Plan | null; /** Onaylanan kullanım şartlarının sürümü; onay yoksa `null`. */ termsVersion: string | null }

/** Yalnızca API modunda bulunur. */
export interface AccountControls {
  /**
   * Hesabı açar ve kayıtları cihazda hazırlar; ekranlar bundan sonra çizilir. Sunucuya ulaşılamazsa
   * cihazda duran son hesap açılır.
   */
  open(): Promise<AccountInfo>
  /** Demo uygulamasından alınan yedeği hesaba ekler; var olan kayıtlar değişmez. */
  importBackup(text: string): Promise<{ added: number; existing: number }>
  /** Cihazdaki bütün kayıtları yedek dosyası içeriği (JSON) olarak döndürür; çevrimdışı ve abonelik bitmişken de çalışır. */
  exportBackup(): Promise<string>
  /** Hazır besin listesini hesaba ekler; var olan kayıtlar değişmez. */
  addStarterFoods(): Promise<{ added: number; existing: number }>
  /** Kullanım şartları onayını sunucuya ve bu cihaza işler. */
  acceptTerms(version: string): Promise<void>
  /** Diyetisyenin tüm kayıtlarını hem sunucudan hem bu cihazdan siler. */
  remove(): Promise<void>
  /** Hesabın bu cihazdaki kopyasını, gönderilmemiş değişiklikler dahil siler (çıkışta). */
  forgetDevice(): Promise<void>
  /** Başka bir sekmede çıkış yapılınca çağrılır; aboneliği kaldıran fonksiyon döner. */
  onClosed(listener: () => void): () => void
}

/**
 * - `idle`: her şey gönderildi. - `syncing`: gönderiliyor. - `offline`: sunucuya ulaşılamıyor.
 * - `signed_out`: oturum kapanmış, yeniden giriş gerekir. - `error`: sunucu değişiklikleri kabul etmedi.
 */
export type SyncState = 'idle' | 'syncing' | 'offline' | 'signed_out' | 'error'
export type SyncStatus = { state: SyncState; /** Sunucuya gönderilmeyi bekleyen kayıt sayısı. */ pending: number; message: string | null }

/** Yalnızca API modunda bulunur: cihazdaki kopyanın sunucuyla eşitlenmesi. */
export interface SyncControls {
  status(): SyncStatus
  subscribe(listener: () => void): () => void
  /** Bekleyenleri hemen gönderir ve yenileri alır; sonucu `status` gösterir. */
  now(): Promise<void>
}

/** Danışanın kendi ekranına erişimi. */
export type ClientAccess =
  | { state: 'none' | 'revoked' }
  | { state: 'invited'; expiresAt: string }
  | { state: 'connected'; email: string; connectedAt: string }

/** Yalnızca API modunda bulunur: danışanı ilgilendiren, internet gerektiren işlemler. Cihazda tutulmaz. */
export interface OnlineControls {
  clientAccess(clientId: string): Promise<ClientAccess>
  /** Yeni davet bağlantısının anahtarı; önceki kullanılmamış bağlantı geçersiz olur. */
  invite(clientId: string): Promise<{ token: string; expiresAt: string }>
  revokeAccess(clientId: string): Promise<void>
  planShare(planId: string): Promise<PlanShare>
  setPlanShare(planId: string, shared: boolean): Promise<PlanShare>
  booking(): Promise<BookingSettings>
  saveBooking(settings: BookingSettings): Promise<BookingSettings>
  /** Danışanların onay bekleyen randevu istekleri. */
  appointmentRequests(): Promise<AppointmentRequest[]>
  /** Onaylanan istek randevuya dönüşür ve cihaza iner. */
  decideRequest(id: string, accept: boolean): Promise<void>
  /** Yakın ve gelecek randevuların görüşme bağlantıları. */
  meetings(): Promise<{ urls: Record<string, string>; lastUrl: string | null }>
  setMeeting(appointmentId: string, url: string | null): Promise<void>
  /** `enabled` değilse düğme gösterilmez; `remaining` bu ay kalan taslak hakkıdır. */
  ai(): Promise<{ enabled: boolean; remaining: number }>
  draftPlan(input: DraftRequest): Promise<DraftMeal[]>
  billing: {
    state(): Promise<BillingState>
    /** Kart formunun adresini verir. */
    checkout(input: CheckoutInput): Promise<{ url: string }>
    /** Durumu ödeme kuruluşuna sorar. */
    refresh(): Promise<BillingState>
    cancel(): Promise<BillingState>
  }
  push: PushApi
}
export type AppointmentRequest = { id: string; clientId: string; startsAt: string; endsAt: string }
export type PushApi = {
  key(): Promise<{ publicKey: string | null }>
  subscribe(subscription: PushSubscriptionJSON): Promise<void>
  unsubscribe(endpoint: string): Promise<void>
}
export type PlanShare = { shared: boolean; access: ClientAccess['state'] }

export type Repositories = {
  mode: 'demo' | 'api'
  clients: ClientRepository
  measurements: MeasurementRepository
  foods: FoodRepository
  mealTypes: MealTypeRepository
  mealPlans: MealPlanRepository
  appointments: AppointmentRepository
  goals: GoalRepository
  /** Devam eden ilaçlar (bitişi olmayanlar) önce, ardından en yeni başlangıç. */
  medications: ClientRecordRepository<ClientMedication, ClientMedicationInput>
  /** Eklenme sırasıyla. */
  conditions: ClientRecordRepository<ClientCondition, ClientConditionInput>
  /** En yeni öneri önce. */
  recommendations: ClientRecordRepository<ClientRecommendation, ClientRecommendationInput>
  demo: DemoControls | null
  account: AccountControls | null
  sync: SyncControls | null
  online: OnlineControls | null
  /** Veri değiştiğinde (bu sekmede veya başka sekmede) çağrılır; aboneliği kaldıran fonksiyon döner. */
  subscribe(listener: () => void): () => void
}
