import { drizzle } from 'drizzle-orm/node-postgres'
import * as schema from './schema'

export function createDb(connectionString: string) {
  return drizzle({ connection: { connectionString, connectionTimeoutMillis: 10_000 }, schema })
}

export type Db = ReturnType<typeof createDb>
