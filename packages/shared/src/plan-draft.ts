/** Yapay zekâ ile liste taslağı: istek biçimi ve taslağın plana eklenmesi. */
import { z } from 'zod'
import { LIMITS, planMealItemInputSchema } from './schemas'
import './zod-tr'

export const DRAFT_DAYS = 7
const macro = z.number().min(0).max(1000).nullable()

export const draftRequestSchema = z.object({
  days: z.int().min(1).max(DRAFT_DAYS),
  energyKcal: z.number().min(800, 'Enerji hedefi en az 800 kcal olmalı').max(5000, 'Enerji hedefi en fazla 5000 kcal olabilir'),
  proteinG: macro,
  carbsG: macro,
  fatG: macro,
  mealTypeIds: z.array(z.uuid()).min(1, 'En az bir öğün seçin').max(8, 'En fazla 8 öğün seçin'),
  /** Danışanın yemedikleri; yapay zekâya gönderilen listeden çıkarılır. */
  excludeFoodIds: z.array(z.uuid()).max(2000),
})
export type DraftRequest = z.infer<typeof draftRequestSchema>

const draftItemSchema = z.object({ foodId: planMealItemInputSchema.shape.foodId, quantity: planMealItemInputSchema.shape.quantity })
/** `dayNumber` taslakta 1'den başlar; plana eklenirken planın gününe çevrilir. */
export const draftMealSchema = z.object({ dayNumber: z.int().min(1).max(LIMITS.planDays), mealTypeId: z.uuid(), items: z.array(draftItemSchema).min(1).max(LIMITS.sortOrder + 1) })
export type DraftMeal = z.infer<typeof draftMealSchema>
