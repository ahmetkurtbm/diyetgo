/** Danışan ekranının verisi. Cihazda saklanmaz; her açılışta sunucudan alınır. */
import type { Appointment, Food, MealPlan, MealType, Measurement, PlanMeal, PlanMealItem } from '@diyetgo/shared'
import { createRequest } from './http'
import { createPushApi } from './push'

export const PORTAL_PATH = '/danisan'
export const inviteUrl = (token: string) => `${window.location.origin}${PORTAL_PATH}/davet/${token}`

export type PortalConnection = { id: string; dietitianName: string }
export type PortalData = {
  dietitianName: string
  clientName: string
  plans: MealPlan[]
  meals: PlanMeal[]
  items: PlanMealItem[]
  /** Besin değerleri gönderilmez; yalnızca satırda yazan alanlar gelir. */
  foods: Pick<Food, 'id' | 'name' | 'brand' | 'baseUnit' | 'portionLabel' | 'portionAmount'>[]
  mealTypes: Pick<MealType, 'id' | 'name' | 'sortOrder'>[]
  measurements: Pick<Measurement, 'id' | 'measuredOn' | 'weightKg' | 'waistCm' | 'hipCm' | 'bodyFatPct'>[]
  appointments: (Pick<Appointment, 'id' | 'startsAt' | 'endsAt' | 'status'> & { meetingUrl: string | null })[]
  /** Diyetisyen internetten randevuyu açtı mı? */
  canBook: boolean
  requests: { id: string; startsAt: string; endsAt: string; declined: boolean }[]
}

export function createPortalApi(request = createRequest()) {
  const post = <T>(path: string, body: object) => request<T>('POST', `/portal${path}`, { json: JSON.stringify(body) })
  return {
    connections: () => request<{ email: string; connections: PortalConnection[] }>('GET', '/portal'),
    invite: (token: string) => post<{ dietitianName: string }>('/invite', { token }),
    accept: (token: string) => post<{ id: string }>('/accept', { token }),
    data: (id: string) => request<PortalData>('GET', `/portal/${id}`),
    addWeight: (id: string, weightKg: number) => post<void>(`/${id}/weight`, { weightKg }),
    slots: (id: string) => request<{ slots: string[] }>('GET', `/portal/${id}/slots`),
    requestAppointment: (id: string, startsAt: string) => post<void>(`/${id}/requests`, { startsAt }),
    withdrawRequest: (id: string, requestId: string) => request<void>('DELETE', `/portal/${id}/requests/${requestId}`),
    push: createPushApi(request),
    leave: (id: string) => request<void>('DELETE', `/portal/${id}`),
  }
}
export type PortalApi = ReturnType<typeof createPortalApi>
