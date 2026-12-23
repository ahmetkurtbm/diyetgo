import type { Plan } from '@diyetgo/shared'
import { createContext, useContext } from 'react'

/** Oturum açmış diyetisyen (yalnızca API modunda); demo modunda `null`. Yerel API'de çıkış yoktur. */
export type Account = { name: string; email: string; signOut: (() => void) | null; plan: Plan | null }

export const AccountContext = createContext<Account | null>(null)

export const useAccount = () => useContext(AccountContext)
