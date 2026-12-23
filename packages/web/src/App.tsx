import { MotionConfig } from 'motion/react'
import type { ReactNode } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router'
import { AppShell } from './components/layout/AppShell'
import { Toaster } from './components/ui/Toaster'
import { RepositoryContext } from './data/context'
import type { Repositories } from './data/repositories'
import { AppointmentsPage } from './features/appointments/AppointmentsPage'
import { ClientDetailPage } from './features/clients/ClientDetailPage'
import { ClientsPage } from './features/clients/ClientsPage'
import { DashboardPage } from './features/dashboard/DashboardPage'
import { FoodsPage } from './features/foods/FoodsPage'
import { LegalPage } from './features/legal/LegalPage'
import { SupportPage } from './features/legal/SupportPage'
import { NotFoundPage } from './features/placeholder/NotFoundPage'
import { PlanDetailPage } from './features/plans/PlanDetailPage'
import { PlansPage } from './features/plans/PlansPage'
import { SettingsPage } from './features/settings/SettingsPage'

export function AppRoutes() {
  return (
    <Routes>
      <Route path="yasal/:slug" element={<LegalPage />} />
      <Route element={<AppShell />}>
        <Route index element={<DashboardPage />} />
        <Route path="clients" element={<ClientsPage />} />
        <Route path="clients/:clientId" element={<ClientDetailPage />} />
        <Route path="foods" element={<FoodsPage />} />
        <Route path="plans" element={<PlansPage />} />
        <Route path="plans/:planId" element={<PlanDetailPage />} />
        <Route path="appointments" element={<AppointmentsPage />} />
        <Route path="settings" element={<SettingsPage />} />
        <Route path="destek" element={<SupportPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}

/** Sağlayıcıları bir araya getirir; testler `AppRoutes`'u bellek içi router ile kullanır. */
export function AppProviders({ repositories, children }: { repositories: Repositories; children: ReactNode }) {
  return (
    <RepositoryContext value={repositories}>
      <MotionConfig reducedMotion="user">
        <Toaster>{children}</Toaster>
      </MotionConfig>
    </RepositoryContext>
  )
}

export default function App({ repositories }: { repositories: Repositories }) {
  return (
    <AppProviders repositories={repositories}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AppProviders>
  )
}
