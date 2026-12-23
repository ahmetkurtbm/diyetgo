/** Demo modu: veriler localStorage'dadır (bkz. `store.ts`), kurallar `local/repositories.ts`'tedir. */
import { createLocalRepositories, type LocalOptions } from '../local/repositories'
import type { Repositories } from '../repositories'
import type { DemoStore } from './store'

export function createDemoRepositories(store: DemoStore, options?: LocalOptions): Repositories {
  const local = createLocalRepositories({ read: () => store.read().data, write: (data) => store.write(data), subscribe: (listener) => store.subscribe(listener) }, options)
  return {
    ...local,
    mode: 'demo',
    account: null,
    sync: null,
    online: null,
    demo: {
      async info() {
        const { seededAt, data } = store.read()
        const counts = Object.fromEntries(Object.entries(data).map(([name, records]) => [name, records.length]))
        return { persistent: store.persistent, seededAt, counts, lastBackupAt: store.lastBackupAt() }
      },
      async reset() {
        store.reset()
      },
      async exportBackup() {
        return store.exportBackup()
      },
      async recordBackup() {
        store.recordBackup()
      },
      async importBackup(text) {
        store.importBackup(text)
      },
    },
  }
}
