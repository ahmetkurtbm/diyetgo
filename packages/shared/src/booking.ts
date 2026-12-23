/** İnternetten randevu ayarı ve görüşme bağlantısı; formda ve sunucuda aynı kurallarla doğrulanır. */
import { z } from 'zod'
import './zod-tr'

export const SLOT_MINUTES = [15, 20, 30, 45, 60, 90, 120] as const
export const NOTICE_HOURS = [0, 2, 4, 12, 24, 48] as const

const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Saat SS:DD biçiminde olmalı')
/** `day`: 1 pazartesi, 7 pazar. */
const workingHoursSchema = z.object({ day: z.int().min(1).max(7), start: timeSchema, end: timeSchema }).refine((h) => h.end > h.start, { path: ['end'], message: 'Bitiş saati başlangıçtan sonra olmalı' })

export const bookingSettingsSchema = z
  .object({
    enabled: z.boolean(),
    slotMinutes: z.union(SLOT_MINUTES.map((m) => z.literal(m))),
    noticeHours: z.union(NOTICE_HOURS.map((h) => z.literal(h))),
    hours: z.array(workingHoursSchema).max(21),
  })
  .superRefine(({ enabled, hours }, ctx) => {
    if (enabled && hours.length === 0) ctx.addIssue({ code: 'custom', path: ['hours'], message: 'En az bir gün için çalışma saati girin' })
    const overlapping = hours.some((a, i) => hours.some((b, j) => j > i && a.day === b.day && a.start < b.end && b.start < a.end))
    if (overlapping) ctx.addIssue({ code: 'custom', path: ['hours'], message: 'Aynı günün saatleri üst üste biniyor' })
  })
export type BookingSettings = z.infer<typeof bookingSettingsSchema>

export const DEFAULT_BOOKING: BookingSettings = { enabled: false, slotMinutes: 45, noticeHours: 12, hours: [] }

// Tarayıcıda da sunucuda da vardır; bu paket ikisinin tiplerini de yüklemediği için yalnızca kullanılan kısmı tanıtılır.
declare const URL: new (value: string) => { protocol: string; username: string; password: string; hostname: string }

/** Danışan bu bağlantıya tıklar; yalnızca `https` adresi kabul edilir. */
export const meetingUrlSchema = z
  .string()
  .trim()
  .max(500)
  .refine((value) => {
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.')
    } catch {
      return false
    }
  }, 'https:// ile başlayan görüşme bağlantısını yapıştırın')
