/** Sunucu istekleri. Hata yanıtı (`{ error: { code, message, … } }`) aynı kodlarla `RepositoryError`'a çevrilir. */
import { RepositoryError, type RepositoryErrorCode } from '../repositories'

const ERROR_CODES = new Set<RepositoryErrorCode>(['validation', 'not_found', 'conflict', 'restricted', 'unauthorized', 'client_account'])

const UNREACHABLE = 'Sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.'
const TIMEOUT = 'Sunucu zamanında yanıt vermedi. Bağlantınızı kontrol edip tekrar deneyin.'
/** Yanıt gelmeyen istek sonsuza dek beklemesin. */
const REQUEST_TIMEOUT_MS = 30_000

type ErrorBody = { error?: { code?: string; message?: string; fieldErrors?: Record<string, string> } }

export type Request = <T>(method: 'GET' | 'POST' | 'DELETE', path: string, options?: { json?: string; timeoutMs?: number }) => Promise<T>

/** `accountId`: istekler ekrandaki hesap içindir; sunucu, giriş yapan başkaysa isteği `conflict` ile reddeder. */
export function createRequest({ baseUrl = '/api', fetch: fetchFn = (input, init) => fetch(input, init), accountId }: { baseUrl?: string; fetch?: typeof fetch; accountId?: () => string | undefined } = {}): Request {
  return async (method, path, { json, timeoutMs = REQUEST_TIMEOUT_MS } = {}) => {
    const account = accountId?.()
    let response: Response
    let data: unknown
    try {
      response = await fetchFn(`${baseUrl}${path}`, {
        method,
        headers: { ...(json !== undefined && { 'Content-Type': 'application/json' }), ...(account !== undefined && { 'x-account-id': account }) },
        body: json,
        signal: AbortSignal.timeout(timeoutMs),
      })
      // Bağlantı yanıtın ortasında da kopabilir; eksik yanıt başarılı sayılmaz.
      const text = await response.text()
      data = parseJson(text)
      if (response.ok && response.status !== 204 && data === undefined) throw new TypeError('Yanıt okunamadı')
    } catch (error) {
      throw new RepositoryError('offline', error instanceof DOMException && error.name === 'TimeoutError' ? TIMEOUT : UNREACHABLE)
    }
    if (response.ok) return data as never
    const error = (data as ErrorBody | undefined)?.error
    if (response.status === 401) throw new RepositoryError('unauthorized', 'Oturumunuz kapandı. Lütfen yeniden giriş yapın.')
    // Sunucu veya gate geçici olarak yanıt veremiyor; değişiklikler cihazda bekler.
    if (response.status >= 500 || response.status === 429) throw new RepositoryError('offline', error?.message ?? UNREACHABLE)
    const code = ERROR_CODES.has(error?.code as RepositoryErrorCode) ? (error!.code as RepositoryErrorCode) : 'validation'
    throw new RepositoryError(code, error?.message ?? 'Beklenmeyen bir sunucu hatası oluştu.', { fieldErrors: error?.fieldErrors })
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
