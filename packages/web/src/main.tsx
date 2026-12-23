import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/nunito-sans'
import '@fontsource-variable/lora'
import './index.css'
import { UpdatePrompt } from './components/layout/UpdatePrompt'
import { createDataSource } from './data'
import { Root } from './Root'

// Danışan ekranı diyetisyenin cihaz deposunu hiç açmaz; yalnızca hesaplı sürümde vardır.
const isPortal = import.meta.env.VITE_DATA_MODE === 'api' && /^\/danisan(\/|$)/.test(window.location.pathname)
const PortalApp = lazy(() => import('./features/portal/PortalApp'))

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isPortal ? (
      <Suspense fallback={null}>
        <PortalApp />
      </Suspense>
    ) : (
      <Root source={createDataSource()} />
    )}
    <UpdatePrompt />
  </StrictMode>,
)
