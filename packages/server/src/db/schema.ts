/**
 * Veritabanı şeması. Alanlar `@diyetgo/shared` şemalarıyla aynı adları taşır;
 * sütun adları snake_case'dir.
 *
 * - Zaman damgaları `timestamptz`, takvim günleri `date`; ikisi de sürücüden metin olarak okunur.
 * - Danışan, besin ve öğün türü ilişkili kayıt varken silinemez (`RESTRICT`).
 * - Plan → öğün → öğün içeriği zinciri `CASCADE` ile silinir.
 * - Randevu, hedef ve öğün çakışmalarını uygulama kaydederken denetler. Çevrimdışı iki cihaz yine de
 *   çakışan kayıt oluşturabilir; bu yüzden veritabanı bunları reddetmez, `services/sync.ts` düzeltir.
 * - Her diyetisyen yalnızca kendi kayıtlarını görür: her tabloda `owner_id` vardır, her sorgu buna göre
 *   süzülür ve kayıtlar arası bağlar sahibi de kapsar.
 * - Giriş ve parola burada tutulmaz; onlar auth projesindedir. `users` yalnızca auth'taki hesabı
 *   buradaki kayıtlara bağlar.
 */
import type { PlanPackageId, WeeklyQuota } from '@diyetgo/shared'
import { sql } from 'drizzle-orm'
import {
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  time,
  timestamp,
  unique,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core'

const id = () => uuid('id').primaryKey().defaultRandom()
const timestamptz = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' })
const stamps = () => ({
  createdAt: timestamptz('created_at').notNull().defaultNow(),
  updatedAt: timestamptz('updated_at').notNull().defaultNow(),
})
const archivedAt = () => timestamptz('archived_at')
const calendarDate = (name: string) => date(name, { mode: 'string' })

export const sexEnum = pgEnum('sex', ['female', 'male'])
export const baseUnitEnum = pgEnum('base_unit', ['g', 'ml', 'exchange'])
export const appointmentStatusEnum = pgEnum('appointment_status', ['scheduled', 'completed', 'cancelled', 'no_show'])
export const goalMethodEnum = pgEnum('goal_method', ['manual', 'mifflin_st_jeor'])
export const mealPlanKindEnum = pgEnum('meal_plan_kind', ['daily', 'options', 'text'])
export const cookingMethodEnum = pgEnum('cooking_method', ['raw', 'boiled', 'steamed', 'grilled', 'baked', 'sauteed', 'stewed', 'fried'])

// ---------- Diyetisyen hesapları ----------

export const users = pgTable('users', {
  id: id(),
  /** auth'taki hesabın kimliği (gate'in imzaladığı `sub`). */
  authId: text('auth_id').notNull().unique(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  /** Kayıtların son sürümü; veri değiştiren her işlemde bir artar (bkz. `recordChanges`). */
  revision: integer('revision').notNull().default(0),
  ...stamps(),
})

/**
 * Deneme süresi ve ödenmiş dönem. `users`'a bağlı değildir: "Verilerimi sil" `users` satırını siler,
 * deneme baştan başlamamalıdır.
 */
export const subscriptions = pgTable('subscriptions', {
  authId: text('auth_id').primaryKey(),
  trialEndsAt: timestamptz('trial_ends_at').notNull(),
  paidUntil: timestamptz('paid_until'),
  /** Ödenen paket (`PLAN_PACKAGES` kimliği). */
  package: text('package'),
  ...stamps(),
})

/**
 * iyzico aboneliği. `sandbox`: deneme ortamında açılmış; canlıya geçince bu satırlar yok sayılır, çünkü
 * kodları canlı ortamda bulunmaz.
 */
export const billing = pgTable('billing', {
  authId: text('auth_id').primaryKey(),
  reference: text('reference').notNull(),
  package: text('package').$type<PlanPackageId>().notNull(),
  status: text('status').$type<'active' | 'unpaid' | 'canceled'>().notNull(),
  sandbox: boolean('sandbox').notNull(),
  ...stamps(),
})

/** Açılmış ödeme formları. Ödenince veya süresi geçince silinir. */
export const billingCheckouts = pgTable(
  'billing_checkouts',
  {
    id: id(),
    authId: text('auth_id').notNull(),
    package: text('package').$type<PlanPackageId>().notNull(),
    token: text('token').notNull(),
    html: text('html'),
    expiresAt: timestamptz('expires_at').notNull(),
    /** Kişi bu arada verilerini silmiş: form yine de ödenirse abonelik iptal edilir. */
    abandoned: boolean('abandoned').notNull().default(false),
    sandbox: boolean('sandbox').notNull(),
    ...stamps(),
  },
  (t) => [index('billing_checkouts_auth_id_idx').on(t.authId)],
)

/** İptal edilmesi gereken abonelikler; iyzico iptali kabul edince silinir. */
export const billingCancellations = pgTable('billing_cancellations', {
  reference: text('reference').primaryKey(),
  authId: text('auth_id').notNull(),
  sandbox: boolean('sandbox').notNull(),
  ...stamps(),
})

/**
 * Onay ve erişim kaydı. `users`'a bilerek bağlı değildir: hesap verisi silinse de onay ve silme kaydı
 * kalır. Danışan adı, kimliği veya sağlık verisi yazılmaz.
 */
export const accountEvents = pgTable(
  'account_events',
  {
    id: id(),
    authId: text('auth_id').notNull(),
    event: text('event').$type<'terms_accepted' | 'data_copied' | 'data_imported' | 'client_erased' | 'data_erased'>().notNull(),
    detail: text('detail'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('account_events_auth_id_created_at_idx').on(t.authId, t.createdAt),
    check('account_events_event', sql`${t.event} in ('terms_accepted', 'data_copied', 'data_imported', 'client_erased', 'data_erased')`),
  ],
)

/** Kaydın sahibi olan diyetisyen. Hesap, kayıtları varken silinemez. */
const ownerId = () =>
  uuid('owner_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' })

// ---------- Uygulama verisi ----------

/** Bağ, sahibi de kapsar: bir diyetisyenin kaydı başka bir diyetisyenin kaydına bağlanamaz. */
const ownedBy = (owner: AnyPgColumn, column: AnyPgColumn, parent: { ownerId: AnyPgColumn; id: AnyPgColumn }, onDelete: 'restrict' | 'cascade') =>
  foreignKey({ columns: [owner, column], foreignColumns: [parent.ownerId, parent.id] }).onDelete(onDelete)

export const clients = pgTable(
  'clients',
  {
    id: id(),
    ownerId: ownerId(),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    birthDate: calendarDate('birth_date'),
    sex: sexEnum('sex'),
    email: text('email'),
    phone: text('phone'),
    notes: text('notes'),
    ...stamps(),
    archivedAt: archivedAt(),
  },
  (t) => [unique('clients_owner_id_id_unique').on(t.ownerId, t.id)],
)

/**
 * Danışanın kendi ekranına girişi. Davet bağlantısındaki anahtarın yalnızca özeti tutulur; danışan
 * bağlanınca özet silinir ve bağlantı bir daha çalışmaz. Cihazlara eşitlenmez.
 */
export const clientAccess = pgTable(
  'client_access',
  {
    id: id(),
    ownerId: ownerId(),
    clientId: uuid('client_id').notNull(),
    tokenHash: text('token_hash').unique(),
    tokenExpiresAt: timestamptz('token_expires_at'),
    /** Bağlanan danışanın auth hesabı. */
    authId: text('auth_id'),
    email: text('email'),
    connectedAt: timestamptz('connected_at'),
    /** Erişim kapatılınca satır kalır: kişi danışan olarak tanınmaya devam eder. */
    revokedAt: timestamptz('revoked_at'),
    ...stamps(),
  },
  (t) => [
    unique('client_access_owner_client_unique').on(t.ownerId, t.clientId),
    index('client_access_auth_id_idx').on(t.authId),
    ownedBy(t.ownerId, t.clientId, clients, 'cascade'),
  ],
)

export const measurements = pgTable(
  'measurements',
  {
    id: id(),
    ownerId: ownerId(),
    clientId: uuid('client_id').notNull(),
    measuredOn: calendarDate('measured_on').notNull(),
    weightKg: doublePrecision('weight_kg'),
    heightCm: doublePrecision('height_cm'),
    waistCm: doublePrecision('waist_cm'),
    hipCm: doublePrecision('hip_cm'),
    /** Uyluk (bacak) çevresi. */
    thighCm: doublePrecision('thigh_cm'),
    bodyFatPct: doublePrecision('body_fat_pct'),
    notes: text('notes'),
    ...stamps(),
  },
  (t) => [index('measurements_client_id_idx').on(t.clientId, t.measuredOn), index('measurements_owner_id_id_idx').on(t.ownerId, t.id), ownedBy(t.ownerId, t.clientId, clients, 'restrict')],
)

export const foods = pgTable(
  'foods',
  {
    id: id(),
    ownerId: ownerId(),
    name: text('name').notNull(),
    brand: text('brand'),
    baseUnit: baseUnitEnum('base_unit').notNull(),
    energyKcal: doublePrecision('energy_kcal').notNull(),
    proteinG: doublePrecision('protein_g').notNull(),
    carbsG: doublePrecision('carbs_g').notNull(),
    fatG: doublePrecision('fat_g').notNull(),
    portionLabel: text('portion_label'),
    portionAmount: doublePrecision('portion_amount'),
    source: text('source'),
    isSample: boolean('is_sample').notNull().default(false),
    cookingMethod: cookingMethodEnum('cooking_method'),
    /** Doluysa kayıt tariftir; pişmiş toplam ağırlık (g). Değerler malzemelerden hesaplanır. */
    recipeYieldG: doublePrecision('recipe_yield_g'),
    ...stamps(),
    archivedAt: archivedAt(),
  },
  (t) => [
    unique('foods_owner_id_id_unique').on(t.ownerId, t.id),
    check('foods_nutrients_non_negative', sql`${t.energyKcal} >= 0 and ${t.proteinG} >= 0 and ${t.carbsG} >= 0 and ${t.fatG} >= 0`),
    check('foods_portion_pair', sql`(${t.portionLabel} is null) = (${t.portionAmount} is null)`),
    check('foods_recipe_yield_positive', sql`${t.recipeYieldG} is null or (${t.recipeYieldG} > 0 and ${t.baseUnit} = 'g')`),
  ],
)

export const mealTypes = pgTable(
  'meal_types',
  {
    id: id(),
    ownerId: ownerId(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull(),
    ...stamps(),
    archivedAt: archivedAt(),
  },
  (t) => [unique('meal_types_owner_id_id_unique').on(t.ownerId, t.id)],
)

export const mealPlans = pgTable(
  'meal_plans',
  {
    id: id(),
    ownerId: ownerId(),
    clientId: uuid('client_id').notNull(),
    title: text('title').notNull(),
    startDate: calendarDate('start_date').notNull(),
    endDate: calendarDate('end_date'),
    notes: text('notes'),
    /** `daily`: gün gün menü; `options`: seçenekli haftalık menü (öğünlerin `day_number`'ı seçenek numarasıdır). */
    kind: mealPlanKindEnum('kind').notNull().default('daily'),
    /** Seçenekli planda öğün türü başına haftalık adet; öğün türlerinin sahipliği servis katmanında doğrulanır. */
    weeklyQuotas: jsonb('weekly_quotas').$type<WeeklyQuota[]>().notNull().default([]),
    ...stamps(),
    archivedAt: archivedAt(),
  },
  (t) => [
    index('meal_plans_client_id_idx').on(t.clientId),
    ownedBy(t.ownerId, t.clientId, clients, 'restrict'),
    unique('meal_plans_owner_id_id_unique').on(t.ownerId, t.id),
    check('meal_plans_date_order', sql`${t.endDate} is null or ${t.endDate} >= ${t.startDate}`),
  ],
)

/** Danışana gösterilen planlar. Satır yoksa danışan planı görmez. Cihazlara eşitlenmez. */
export const planShares = pgTable(
  'plan_shares',
  {
    mealPlanId: uuid('meal_plan_id').primaryKey(),
    ownerId: ownerId(),
    /** Plan sonradan başka danışana verilirse paylaşım geçersiz kalır. */
    clientId: uuid('client_id').notNull(),
    sharedAt: timestamptz('shared_at').notNull().defaultNow(),
  },
  (t) => [ownedBy(t.ownerId, t.mealPlanId, mealPlans, 'cascade')],
)

export const planMeals = pgTable(
  'plan_meals',
  {
    id: id(),
    ownerId: ownerId(),
    mealPlanId: uuid('meal_plan_id').notNull(),
    dayNumber: integer('day_number').notNull(),
    mealTypeId: uuid('meal_type_id').notNull(),
    time: time('time'),
    notes: text('notes'),
    ...stamps(),
  },
  (t) => [
    // Aynı gün aynı öğün türü bir kez bulunur; iki cihaz aynı öğünü ayrı ayrı eklerse eşitleme birleştirir.
    index('plan_meals_plan_day_type_idx').on(t.mealPlanId, t.dayNumber, t.mealTypeId),
    index('plan_meals_meal_type_id_idx').on(t.mealTypeId),
    unique('plan_meals_owner_id_id_unique').on(t.ownerId, t.id),
    ownedBy(t.ownerId, t.mealPlanId, mealPlans, 'cascade'),
    ownedBy(t.ownerId, t.mealTypeId, mealTypes, 'restrict'),
    check('plan_meals_day_number_positive', sql`${t.dayNumber} >= 1`),
  ],
)

export const planMealItems = pgTable(
  'plan_meal_items',
  {
    id: id(),
    ownerId: ownerId(),
    planMealId: uuid('plan_meal_id').notNull(),
    foodId: uuid('food_id').notNull(),
    /** Besinin temel birimi (g/ml) cinsinden. */
    quantity: doublePrecision('quantity').notNull(),
    sortOrder: integer('sort_order').notNull(),
    notes: text('notes'),
    ...stamps(),
  },
  (t) => [
    index('plan_meal_items_plan_meal_id_idx').on(t.planMealId),
    index('plan_meal_items_food_id_idx').on(t.foodId),
    index('plan_meal_items_owner_id_id_idx').on(t.ownerId, t.id),
    ownedBy(t.ownerId, t.planMealId, planMeals, 'cascade'),
    ownedBy(t.ownerId, t.foodId, foods, 'restrict'),
    check('plan_meal_items_quantity_positive', sql`${t.quantity} > 0`),
  ],
)

export const appointments = pgTable(
  'appointments',
  {
    id: id(),
    ownerId: ownerId(),
    clientId: uuid('client_id').notNull(),
    startsAt: timestamptz('starts_at').notNull(),
    endsAt: timestamptz('ends_at').notNull(),
    status: appointmentStatusEnum('status').notNull().default('scheduled'),
    notes: text('notes'),
    ...stamps(),
  },
  (t) => [
    index('appointments_owner_starts_at_idx').on(t.ownerId, t.startsAt),
    index('appointments_client_id_idx').on(t.clientId),
    ownedBy(t.ownerId, t.clientId, clients, 'restrict'),
    check('appointments_time_order', sql`${t.endsAt} > ${t.startsAt}`),
    unique('appointments_owner_id_id_unique').on(t.ownerId, t.id),
  ],
)

/** Görüntülü görüşme bağlantısı. Cihazlara eşitlenmez. */
export const appointmentMeetings = pgTable(
  'appointment_meetings',
  {
    appointmentId: uuid('appointment_id').primaryKey(),
    ownerId: ownerId(),
    url: text('url').notNull(),
    ...stamps(),
  },
  (t) => [ownedBy(t.ownerId, t.appointmentId, appointments, 'cascade')],
)

/** Gönderilmiş hatırlatmalar; aynı randevu saati iki kez hatırlatılmaz. */
export const appointmentReminders = pgTable(
  'appointment_reminders',
  {
    appointmentId: uuid('appointment_id')
      .notNull()
      .references(() => appointments.id, { onDelete: 'cascade' }),
    startsAt: timestamptz('starts_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.appointmentId, t.startsAt] })],
)

/** İnternetten randevu ayarı. */
export const bookingSettings = pgTable('booking_settings', {
  ownerId: uuid('owner_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull(),
  slotMinutes: integer('slot_minutes').notNull(),
  noticeHours: integer('notice_hours').notNull(),
  hours: jsonb('hours').$type<{ day: number; start: string; end: string }[]>().notNull(),
  ...stamps(),
})

/** Danışanın onay bekleyen veya reddedilen istekleri. Onaylanınca satır silinir ve randevu oluşur. */
export const appointmentRequests = pgTable(
  'appointment_requests',
  {
    id: id(),
    ownerId: ownerId(),
    clientId: uuid('client_id').notNull(),
    startsAt: timestamptz('starts_at').notNull(),
    endsAt: timestamptz('ends_at').notNull(),
    declinedAt: timestamptz('declined_at'),
    ...stamps(),
  },
  (t) => [index('appointment_requests_owner_starts_at_idx').on(t.ownerId, t.startsAt), ownedBy(t.ownerId, t.clientId, clients, 'cascade')],
)

/** Yapay zekâ taslağı sayısı, ay başına. Hesap verisi silinse de kalır; silip açarak hak yenilenmez. */
export const aiUsage = pgTable(
  'ai_usage',
  {
    authId: text('auth_id').notNull(),
    month: text('month').notNull(),
    used: integer('used').notNull(),
  },
  (t) => [primaryKey({ columns: [t.authId, t.month] })],
)

/** Bildirim gönderilecek cihazlar; diyetisyen ve danışan için ortaktır. */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: id(),
    authId: text('auth_id').notNull(),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    ...stamps(),
  },
  (t) => [index('push_subscriptions_auth_id_idx').on(t.authId)],
)

export const clientGoals = pgTable(
  'client_goals',
  {
    id: id(),
    ownerId: ownerId(),
    clientId: uuid('client_id').notNull(),
    validFrom: calendarDate('valid_from').notNull(),
    validTo: calendarDate('valid_to'),
    energyKcal: doublePrecision('energy_kcal').notNull(),
    proteinG: doublePrecision('protein_g').notNull(),
    carbsG: doublePrecision('carbs_g').notNull(),
    fatG: doublePrecision('fat_g').notNull(),
    method: goalMethodEnum('method').notNull(),
    activityFactor: doublePrecision('activity_factor'),
    notes: text('notes'),
    ...stamps(),
  },
  (t) => [
    index('client_goals_client_id_idx').on(t.clientId, t.validFrom),
    index('client_goals_owner_id_id_idx').on(t.ownerId, t.id),
    ownedBy(t.ownerId, t.clientId, clients, 'restrict'),
    check('client_goals_date_order', sql`${t.validTo} is null or ${t.validTo} >= ${t.validFrom}`),
  ],
)

// ---------- Danışanın sağlık bilgileri ve öneriler ----------

/** Danışana bağlı, sahibi olan ve yalnızca danışan altında listelenen kayıtlar için ortak sütunlar. */
const clientChild = () => ({
  id: id(),
  ownerId: ownerId(),
  clientId: uuid('client_id').notNull(),
})

export const clientMedications = pgTable(
  'client_medications',
  {
    ...clientChild(),
    name: text('name').notNull(),
    dose: text('dose'),
    frequency: text('frequency'),
    startedOn: calendarDate('started_on'),
    endedOn: calendarDate('ended_on'),
    notes: text('notes'),
    ...stamps(),
  },
  (t) => [
    index('client_medications_client_id_idx').on(t.ownerId, t.clientId),
    ownedBy(t.ownerId, t.clientId, clients, 'restrict'),
    check('client_medications_date_order', sql`${t.startedOn} is null or ${t.endedOn} is null or ${t.endedOn} >= ${t.startedOn}`),
  ],
)

export const clientConditions = pgTable(
  'client_conditions',
  {
    ...clientChild(),
    name: text('name').notNull(),
    diagnosedOn: calendarDate('diagnosed_on'),
    notes: text('notes'),
    ...stamps(),
  },
  (t) => [index('client_conditions_client_id_idx').on(t.ownerId, t.clientId), ownedBy(t.ownerId, t.clientId, clients, 'restrict')],
)

export const clientRecommendations = pgTable(
  'client_recommendations',
  {
    ...clientChild(),
    givenOn: calendarDate('given_on').notNull(),
    text: text('text').notNull(),
    ...stamps(),
  },
  (t) => [
    index('client_recommendations_client_id_idx').on(t.ownerId, t.clientId, t.givenOn),
    ownedBy(t.ownerId, t.clientId, clients, 'restrict'),
  ],
)

// ---------- Tarif malzemeleri ----------

/**
 * Tarifin malzemeleri. Sahiplik tarif (besin) üzerinden doğrulanır; tarif silinince malzemeleri de
 * silinir, malzeme olarak kullanılan besin silinemez (`RESTRICT`).
 */
export const recipeIngredients = pgTable(
  'recipe_ingredients',
  {
    id: id(),
    ownerId: ownerId(),
    recipeId: uuid('recipe_id').notNull(),
    foodId: uuid('food_id').notNull(),
    quantity: doublePrecision('quantity').notNull(),
    sortOrder: integer('sort_order').notNull(),
    ...stamps(),
  },
  (t) => [
    index('recipe_ingredients_recipe_id_idx').on(t.recipeId),
    index('recipe_ingredients_food_id_idx').on(t.foodId),
    index('recipe_ingredients_owner_id_id_idx').on(t.ownerId, t.id),
    ownedBy(t.ownerId, t.recipeId, foods, 'cascade'),
    ownedBy(t.ownerId, t.foodId, foods, 'restrict'),
    check('recipe_ingredients_quantity_positive', sql`${t.quantity} > 0`),
    check('recipe_ingredients_not_self', sql`${t.recipeId} <> ${t.foodId}`),
  ],
)

// ---------- Eşitleme ve geçmiş ----------

/**
 * Her kayıt değişikliği. Cihazlar son gördükleri sürümden sonrasını buradan öğrenir; `previous`
 * değişen veya silinen kaydın eski hâlidir. Eski satırlar bir süre sonra silinir.
 */
export const recordChanges = pgTable(
  'record_changes',
  {
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    revision: integer('revision').notNull(),
    collection: text('collection').notNull(),
    recordId: uuid('record_id').notNull(),
    deleted: boolean('deleted').notNull(),
    /** Yalnızca `updatedAt` ilerledi: planın veya tarifin parçaları değişti, kendisi değil. */
    touched: boolean('touched').notNull().default(false),
    /** Değişikliği yapan cihaz; sunucunun kendi düzeltmelerinde boştur ve çakışma sayılmaz. */
    device: uuid('device'),
    previous: jsonb('previous').$type<Record<string, unknown>>(),
    /** Değişikliğin cihazda yapıldığı an. */
    changedAt: timestamptz('changed_at').notNull(),
    /** Sunucuya ulaştığı an. */
    loggedAt: timestamptz('logged_at').notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.ownerId, t.collection, t.recordId, t.revision] }),
    index('record_changes_owner_revision_idx').on(t.ownerId, t.revision),
  ],
)
