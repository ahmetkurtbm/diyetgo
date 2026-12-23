import type { Plan } from '@diyetgo/shared'

/** Sunucunun bildirdiği durum eskimiş olabilir; bitip bitmediği her seferinde bitiş anından bulunur. */
export function planState({ endsAt }: Plan, now = new Date()) {
  const remaining = Date.parse(endsAt) - now.getTime()
  return { expired: remaining <= 0, daysLeft: Math.max(0, Math.ceil(remaining / 86_400_000)) }
}
