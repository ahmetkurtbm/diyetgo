/**
 * Diyetisyenin kim olduğunu gate söyler: her isteğe `x-gate-identity` başlığında, `SIGNING_SECRET` ile
 * imzalanmış ve 60 saniye geçerli bir JWT ekler. Giriş, parola ve oturum auth ile gate'in işidir.
 */
import { jwtVerify } from 'jose'

export const IDENTITY_HEADER = 'x-gate-identity'

export type GateUser = { authId: string; name: string; email: string }

/** gate'siz yerel geliştirmede kullanılan hesap; `db:seed` örnek verileri buna yükler. */
export const LOCAL_USER: GateUser = { authId: 'demo', name: 'Demo Diyetisyen', email: 'diyetisyen@example.com' }

/** `invalid`: istek gate'ten gelmemiş. `null`: gate'ten gelmiş ama ziyaretçi giriş yapmamış. */
export async function readIdentity(token: string | undefined, secret: string): Promise<GateUser | null | 'invalid'> {
  try {
    const { payload } = await jwtVerify(token ?? '', new TextEncoder().encode(secret), {
      algorithms: ['HS256'],
      issuer: 'gate',
      audience: 'api',
      maxTokenAge: '60s',
      clockTolerance: 5,
      requiredClaims: ['exp'],
    })
    const { sub, name, email } = payload
    if (!sub) return null
    return typeof name === 'string' && typeof email === 'string' ? { authId: sub, name, email } : 'invalid'
  } catch {
    return 'invalid'
  }
}
