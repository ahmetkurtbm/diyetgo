import type { PushApi } from '../repositories'
import type { createRequest } from './http'

export const createPushApi = (request: ReturnType<typeof createRequest>): PushApi => ({
  key: () => request('GET', '/push'),
  subscribe: (subscription) => request('POST', '/push', { json: JSON.stringify(subscription) }),
  unsubscribe: (endpoint) => request('POST', '/push/remove', { json: JSON.stringify({ endpoint }) }),
})
