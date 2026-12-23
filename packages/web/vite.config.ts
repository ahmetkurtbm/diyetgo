import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const isDemo = (process.env.VITE_DATA_MODE ?? loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'VITE_').VITE_DATA_MODE ?? 'demo') === 'demo'
  const description = `Diyetisyenler için danışan, beslenme planı ve randevu yönetimi${isDemo ? ' (demo)' : ''}.`
  return {
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  plugins: [
    react(),
    tailwindcss(),
    { name: 'diyetgo-description', transformIndexHtml: (html: string) => html.replace('%DESCRIPTION%', description) },
    // Ana ekrana eklenebilen uygulama (PWA). Service worker yalnızca derlenmiş uygulamada çalışır;
    // uygulama dosyalarını önbelleğe alır, veriyi (localStorage veya API) önbelleğe almaz.
    VitePWA({
      registerType: 'prompt',
      // Hesaplı sürümde dosyalar gate'in arkasındadır; manifest de oturum çereziyle istenmeli.
      useCredentials: !isDemo,
      includeAssets: ['favicon.svg', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'Diyetgo',
        short_name: 'Diyetgo',
        description,
        lang: 'tr',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#13301f',
        background_color: '#f8fafc',
        icons: [
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // Telefon bildirimini gösteren kod (`public/push-handler.js`).
        importScripts: ['push-handler.js'],
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        // Tek sayfalı uygulama: çevrimdışı açılan her adres index.html'e düşer; API istekleri ve gate'in
        // giriş, çıkış sayfaları hariç.
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/(api|gate)(\/|$)/],
      },
    }),
  ],
  // API modunda (`VITE_DATA_MODE=api`) geliştirme sunucusu `/api` isteklerini yerel Express'e iletir.
  // Port, server ile aynı şekilde kökteki .env dosyasındaki `PORT`'tan okunur; yalnızca bu yapılandırmada kullanılır.
  server: {
    proxy: { '/api': `http://127.0.0.1:${loadEnv(mode, fileURLToPath(new URL('../..', import.meta.url)), 'PORT').PORT ?? '3001'}` },
  },
  test: {
    environment: 'happy-dom',
    setupFiles: ['./src/test-setup.ts'],
    // Besin listesi 200'ü aşkın satır çizer; happy-dom'da varsayılan 5 sn yetmeyebilir.
    testTimeout: 20_000,
  },
}
})
