import { dropSubscription } from '../../lib/push'

/** Giriş ve çıkış gate'in sayfalarındadır; oturum çerezini de yalnızca gate okur. */

export function goToLogin() {
  window.location.assign(`/gate/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`)
}

/** Çıkış bir form gönderimidir: bağlantıya tıklatarak kimse çıkış yaptırılamaz. */
export async function signOut() {
  // Çıkış yapılan cihaza bildirim gelmesin; sunucudaki kayıt ilk gönderimde kendiliğinden silinir.
  await dropSubscription()
  const form = document.createElement('form')
  form.method = 'post'
  form.action = '/gate/logout'
  document.body.append(form)
  form.submit()
}
