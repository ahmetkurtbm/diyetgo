/** Testlerde giriş yapmış diyetisyen: istekler gate'in imzaladığı kimlikle gider. */
import { randomUUID } from 'node:crypto'
import { SignJWT } from 'jose'
import request from 'supertest'
import { ACCOUNT_HEADER, createApp } from '../app'
import { IDENTITY_HEADER, type GateUser } from '../identity'
import { ownerIdFor } from '../services/account'
import { db } from './db'

export const TEST_SECRET = 'diyetgo-test-secret-0123456789abcdefghij'
export const app = createApp(db, { signingSecret: TEST_SECRET })

/** gate'in kimlik başlığı; `claims` ile bozuk kimlikler denenir. */
export function sign(user: GateUser | null, { secret = TEST_SECRET, issuer = 'gate', audience = 'api', age = 0 } = {}) {
  const issuedAt = Math.floor(Date.now() / 1000) - age
  const jwt = new SignJWT(user ? { name: user.name, email: user.email } : {}).setProtectedHeader({ alg: 'HS256' })
  if (user) jwt.setSubject(user.authId)
  return jwt.setIssuer(issuer).setAudience(audience).setIssuedAt(issuedAt).setExpirationTime(issuedAt + 60).sign(new TextEncoder().encode(secret))
}

/** Kimlikle (veya kimliksiz) istek gönderen supertest sarmalayıcısı. `accountId`: ekrandaki hesap. */
export function client(identity?: string, accountId?: string) {
  const withIdentity = (test: request.Test) => test.set({ ...(identity && { [IDENTITY_HEADER]: identity }), ...(accountId && { [ACCOUNT_HEADER]: accountId }) })
  return {
    get: (url: string) => withIdentity(request(app).get(url)),
    post: (url: string) => withIdentity(request(app).post(url)),
    put: (url: string) => withIdentity(request(app).put(url)),
    delete: (url: string) => withIdentity(request(app).delete(url)),
  }
}

/** İlk kez giriş yapan yeni bir diyetisyen. */
export async function signUp(name = 'Test Diyetisyen') {
  const user = { authId: randomUUID(), name, email: `${randomUUID()}@example.com` }
  const identity = await sign(user)
  const userId = await ownerIdFor(db, user)
  return { user, userId, identity, http: client(identity, userId) }
}
