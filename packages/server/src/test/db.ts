import { sql } from 'drizzle-orm'
import { createDb } from '../db/client'
import { testDatabaseUrl } from './test-database'

// `testDatabaseUrl()` adı doğrulamadan geçmezse bağlantı hiç kurulmaz.
export const db = createDb(testDatabaseUrl())

/** Tüm tabloları boşaltır. Yalnızca doğrulanmış test veritabanında çalışır. */
export async function resetDatabase() {
  await db.execute(sql`
    truncate table record_changes, recipe_ingredients, plan_meal_items, plan_meals, meal_plans, appointments, client_goals,
      measurements, client_medications, client_conditions, client_recommendations, clients, foods, meal_types, users, subscriptions,
      account_events, client_access, plan_shares, ai_usage, appointment_meetings, billing, billing_cancellations, billing_checkouts, appointment_reminders, booking_settings, appointment_requests, push_subscriptions
  `)
}
