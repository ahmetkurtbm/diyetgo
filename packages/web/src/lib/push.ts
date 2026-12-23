/** Bu cihazı telefon bildirimlerine kaydeder. İzin istemez; izin verilmediyse bir şey yapmaz. */
import type { PushApi } from '../data/repositories'

async function pushRegistration(): Promise<ServiceWorkerRegistration | undefined> {
  if (typeof Notification === 'undefined' || !('PushManager' in window) || !navigator.serviceWorker) return undefined
  return navigator.serviceWorker.getRegistration()
}

function decodeKey(key: string): Uint8Array<ArrayBuffer> {
  const text = atob(key.replaceAll('-', '+').replaceAll('_', '/'))
  return Uint8Array.from(text, (character) => character.charCodeAt(0))
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => a !== null && a.byteLength === b.length && new Uint8Array(a).every((byte, i) => byte === b[i])

/** Cihaz kaydedildiyse `true`. Hata bildirilmez: uygulama içi hatırlatmalar yine çalışır. */
export async function enablePush(api: PushApi): Promise<boolean> {
  try {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false
    // İlk açılışta kurulum sürüyor olabilir; geliştirme sunucusunda hiç kayıt olmaz.
    const registration = (await pushRegistration()) && (await navigator.serviceWorker.ready)
    const { publicKey } = await api.key()
    if (!registration || !publicKey) return false
    const applicationServerKey = decodeKey(publicKey)
    let subscription = await registration.pushManager.getSubscription()
    if (subscription && !sameKey(subscription.options.applicationServerKey, applicationServerKey)) {
      await subscription.unsubscribe()
      subscription = null
    }
    subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
    await api.subscribe(subscription.toJSON())
    return true
  } catch {
    return false
  }
}

/** Yalnızca bu cihazdaki kaydı kaldırır. */
export async function dropSubscription(): Promise<string | undefined> {
  try {
    const subscription = await (await pushRegistration())?.pushManager.getSubscription()
    await subscription?.unsubscribe()
    return subscription?.endpoint
  } catch {
    return undefined
  }
}

export async function disablePush(api: PushApi): Promise<void> {
  const endpoint = await dropSubscription()
  if (endpoint) await api.unsubscribe(endpoint).catch(() => undefined)
}
